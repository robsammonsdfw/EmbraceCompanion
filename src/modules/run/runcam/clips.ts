// ============================================================================
// Runcam clips: putting the numbers on a clip the camera has recorded.
//
// The camera's clip carries nothing that was drawn over the preview, so the
// numbers are laid on afterwards (shell/media.ts exportClip):
//   1. The numbers logged once a second become stretches of the clip
//      (numbers.ts clipSpans).
//   2. The hidden drawing page draws one see-through strip for each stretch,
//      and the EmbraceHealthAI name, with iStride's share drawing code.
//   3. The export writes an upright 1080 × 1920 clip with them laid over it.
//   4. A still is taken for the shots page, and the camera's own clip is
//      deleted.
// The work carries on when the member goes back to the camera. A clip that
// wasn't finished (Runcam was closed, the phone was locked) stays as the
// camera left it and is finished the next time it's opened or Runcam shots is.
//
// A clip has no sound and never leaves the phone unless the member shares it.
// ============================================================================

import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { deleteGeneratedFile, extractThumbnail } from 'react-native-nitro-media-kit';

import { exportClip, filePath, fileUri, type ClipOverlay } from '@/shell/media';

import type { Drawer } from './drawing';
import { CLIP_SECONDS, clipSpans } from './numbers';
import { clipFile, getShot, posterFile, rawClipFile, rawClips, updateClip, type Shot } from './shots';

/** The finished clip: upright, the shape of a story. */
const OUT_W = 1080;
const OUT_H = 1920;
// Where the numbers and the name sit, in the finished clip's pixels: the same
// places a Runcam photo has them. The export limits the total area of the
// pictures laid over a clip to about 6 million pixels to be safe on every
// phone (RUNCAM_SHELL.md): 30 strips × 1000 × 190 plus the name is 5.75 million.
const STRIP = { x: 40, y: 1515, width: 1000, height: 190 };
const NAME = { x: 240, y: 1830, width: 600, height: 80 };
/** Well past any clip's end; the export trims each picture to the clip's real length. */
const PAST_THE_END_MS = (CLIP_SECONDS + 5) * 1000;
/** After this many failed tries a clip is only tried again when the member asks. */
export const AUTO_TRIES = 2;

// ── What the screens watch ──────────────────────────────────────────────────

export interface ClipJob { stage: 'drawing' | 'exporting'; fraction: number }

const jobs = new Map<string, ClipJob>();
const running = new Map<string, Promise<Shot | null>>();
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version += 1; listeners.forEach((l) => l()); };
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const setJob = (id: string, job: ClipJob) => {
  const was = jobs.get(id);
  // Whole percents only: the export reports far more often than a bar needs.
  if (was && was.stage === job.stage && Math.round(was.fraction * 100) === Math.round(job.fraction * 100)) return;
  jobs.set(id, job);
  emit();
};

/** How far along a clip is, or null when nothing is being done to it. Re-renders as it moves. */
export const useClipJob = (id: string | null): ClipJob | null => {
  // Read from the list above each time; the compiler would hand back the first answer for an id.
  'use no memo';
  useSyncExternalStore(subscribe, () => version, () => version);
  return id ? jobs.get(id) ?? null : null;
};

/** True while any clip is having its numbers put on. */
export const useClipBusy = (): boolean => {
  useSyncExternalStore(subscribe, () => version, () => version);
  return jobs.size > 0;
};

// ── The work ────────────────────────────────────────────────────────────────

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

const writePng = async (dir: Directory, name: string, base64: string): Promise<string> => {
  const file = new File(dir, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(base64, { encoding: 'base64' });
  return file.uri;
};

/** A still from the finished clip, for the shots page. The clip is fine without one. */
const makePoster = async (id: string, clipMs: number): Promise<boolean> => {
  try {
    const made = await extractThumbnail(filePath(clipFile(id).uri), { timeMs: Math.min(500, Math.floor(clipMs / 2)), maxLongEdge: 720, quality: 0.8 });
    if (!made.ok || !made.outputUri) return false;
    const from = new File(fileUri(made.outputUri));
    const to = posterFile(id);
    if (to.exists) to.delete();
    await from.copy(to);
    await deleteGeneratedFile(made.outputUri).catch(() => false);
    return to.exists;
  } catch {
    return false;
  }
};

const work = async (drawer: Drawer, id: string): Promise<Shot | null> => {
  const shot = getShot(id);
  if (!shot || !shot.clip || shot.clip.state === 'done') return shot;
  const raw = rawClipFile(id);
  if (!raw.exists) return updateClip(id, { tries: AUTO_TRIES, error: 'The clip is no longer on this phone.' });

  const dir = new Directory(Paths.cache, `runcam-strips-${id}`);
  try {
    // 1 and 2: the pictures. A failure here is the drawing page going away
    // (Runcam was closed), not the clip's fault, so it isn't counted as a try.
    setJob(id, { stage: 'drawing', fraction: 0 });
    let overlays: ClipOverlay[];
    try {
      if (dir.exists) dir.delete();
      dir.create({ intermediates: true });
      const spans = clipSpans(shot.clip.ticks, PAST_THE_END_MS);
      overlays = [];
      for (let i = 0; i < spans.length; i += 1) {
        const png = await drawer.strip({ ...shot.draw, lead: spans[i].lead }, STRIP.width, STRIP.height);
        overlays.push({ path: await writePng(dir, `numbers-${i}.png`, png), startMs: spans[i].startMs, endMs: spans[i].endMs, ...STRIP });
        setJob(id, { stage: 'drawing', fraction: (i + 1) / spans.length });
      }
      overlays.push({ path: await writePng(dir, 'name.png', await drawer.name(NAME.width, NAME.height)), startMs: 0, endMs: PAST_THE_END_MS, ...NAME });
    } catch {
      return getShot(id);
    }

    // 3: the export.
    setJob(id, { stage: 'exporting', fraction: 0 });
    try {
      const out = await exportClip(
        { input: raw.uri, output: clipFile(id).uri, width: OUT_W, height: OUT_H, overlays },
        (fraction) => setJob(id, { stage: 'exporting', fraction }),
      );
      // 4: the still, then the camera's own clip can go.
      const poster = await makePoster(id, out.durationMs);
      const done = updateClip(id, { state: 'done', ms: out.durationMs, error: null, poster });
      // Deleted while it was being made: nothing is left behind.
      if (!done) { try { const f = clipFile(id); if (f.exists) f.delete(); const p = posterFile(id); if (p.exists) p.delete(); } catch { /* gone */ } }
      try { if (raw.exists) raw.delete(); } catch { /* already gone */ }
      return done;
    } catch (e) {
      return updateClip(id, { tries: (getShot(id)?.clip?.tries ?? 0) + 1, error: say(e) });
    }
  } finally {
    try { if (dir.exists) dir.delete(); } catch { /* cache: the phone clears it */ }
  }
};

/**
 * Puts the numbers on a clip. Safe to call again while it's running: the same
 * work is handed back. Resolves to the shot as it stands afterwards (finished,
 * or still as the camera left it with why), or null if it was deleted.
 */
export const finishClip = (drawer: Drawer, id: string): Promise<Shot | null> => {
  const going = running.get(id);
  if (going) return going;
  const job = work(drawer, id).finally(() => { running.delete(id); jobs.delete(id); emit(); });
  running.set(id, job);
  return job;
};

/** Finishes, one at a time, every clip that was left as the camera made it. */
export const finishWaitingClips = async (drawer: Drawer): Promise<void> => {
  for (const shot of rawClips()) {
    if ((shot.clip?.tries ?? 0) >= AUTO_TRIES) continue;
    await finishClip(drawer, shot.id).catch(() => null);
  }
};
