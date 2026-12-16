// ============================================================================
// Recordings of each snore, for the player — on unless the member turns it off
// (Rob, Dec 15 2026: on by default, phone only, 7 days).
// ============================================================================
// Keeps the last 10 seconds of sound in memory. When a snore-like sound ends
// (at least 30 s after the last clip), those 10 seconds are written, at 8 kHz,
// to a WAV file in the Companion's own folder on this phone: about 160 KB each.
// At most 100 per night (about 16 MB); past that the quietest is dropped.
//
// Clips never leave the phone: nothing here uploads. They're deleted after
// seven days, or whenever the member deletes them. To keep one longer the
// member saves it with the share menu (Save to Files → iCloud Drive on an
// iPhone; Google Drive or Files on Android).
// ============================================================================

import { Directory, File, Paths } from 'expo-file-system';

import type { Sound } from './detector';

export const MAX_CLIPS = 100;
export const CLIP_SEC = 10;
export const KEEP_DAYS = 7;
const AFTER_SEC = 1.5;          // keep recording this long after the sound ends, then save
const MIN_APART_SEC = 30;       // one clip per half minute of snoring at most
const CLIP_RATE = 8_000;        // snoring is low-pitched: 8 kHz keeps it and halves the size
const MIN_DB = 8;               // only clearly audible sounds

/** atSec: the snore, in seconds from the start of the night; fromSec: where the clip's 10 s begin. */
export type ClipInfo = { file: string; atSec: number; fromSec?: number; peakDb: number };

export const clipsFolder = () => new Directory(Paths.document, 'snoring-clips');
const nightFolder = (nightId: string) => new Directory(clipsFolder(), nightId);

/** Mono float samples → 16-bit WAV bytes. */
export const wavBytes = (samples: Float32Array, sampleRate: number): Uint8Array => {
  const dataLen = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, dataLen, true);
  for (let i = 0; i < samples.length; i++) {
    const x = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Uint8Array(buf);
};

export class ClipKeeper {
  private readonly nightId: string;
  private ring: Float32Array | null = null;
  private at = 0;
  private filled = 0;
  private rate = 16_000;
  private pendingAfter = 0;          // samples still to hear before saving
  private pendingSound: Sound | null = null;
  private lastSavedAt = -Infinity;
  private kept: ClipInfo[] = [];
  private writing: Promise<void> = Promise.resolve();

  constructor(nightId: string) { this.nightId = nightId; }

  get count() { return this.kept.length; }

  feed(samples: Float32Array, sampleRate: number) {
    if (!this.ring || this.rate !== sampleRate) { this.rate = sampleRate; this.ring = new Float32Array(sampleRate * CLIP_SEC); this.at = 0; this.filled = 0; }
    const ring = this.ring;
    for (let i = 0; i < samples.length; i++) { ring[this.at] = samples[i]; this.at = (this.at + 1) % ring.length; }
    this.filled = Math.min(ring.length, this.filled + samples.length);
    if (this.pendingSound) {
      this.pendingAfter -= samples.length;
      if (this.pendingAfter <= 0) { const s = this.pendingSound; this.pendingSound = null; this.save(s); }
    }
  }

  /** A sound just ended (detector.onSound). Worth keeping if it's snore-like and louder than the quietest kept clip. */
  consider(s: Sound) {
    if (!s.snoreLike || s.peakDb < MIN_DB || this.pendingSound) return;
    if (s.start - this.lastSavedAt < MIN_APART_SEC) return;
    const quietest = this.kept.length < MAX_CLIPS ? -Infinity : Math.min(...this.kept.map((k) => k.peakDb));
    if (s.peakDb <= quietest) return;
    this.pendingSound = s;
    this.pendingAfter = Math.round(AFTER_SEC * this.rate);
  }

  private save(s: Sound) {
    if (!this.ring) return;
    const ring = this.ring;
    const out = new Float32Array(this.filled);
    const start = (this.at - this.filled + ring.length) % ring.length;
    for (let i = 0; i < this.filled; i++) out[i] = ring[(start + i) % ring.length];
    const step = Math.max(1, Math.round(this.rate / CLIP_RATE));
    const small = new Float32Array(Math.floor(out.length / step));
    for (let i = 0; i < small.length; i++) { let sum = 0; for (let k = 0; k < step; k++) sum += out[i * step + k]; small[i] = sum / step; }
    const rate = Math.round(this.rate / step);
    this.lastSavedAt = s.start;
    this.writing = this.writing.then(async () => {
      const dir = nightFolder(this.nightId);
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const file = new File(dir, `clip-${Math.round(s.start)}.wav`);
      if (file.exists) file.delete();
      file.create();
      await file.write(wavBytes(small, rate));
      this.kept.push({ file: file.uri, atSec: Math.round(s.start), fromSec: Math.max(0, Math.round(s.end + AFTER_SEC - small.length / rate)), peakDb: Math.round(s.peakDb * 10) / 10 });
      if (this.kept.length > MAX_CLIPS) {
        this.kept.sort((a, b) => b.peakDb - a.peakDb);
        const drop = this.kept.splice(MAX_CLIPS);
        for (const d of drop) { try { new File(d.file).delete(); } catch { /* already gone */ } }
      }
    }).catch(() => undefined);
  }

  /** Waits for the last write; the clips, in the order of the night. */
  async finish(): Promise<ClipInfo[]> {
    await this.writing;
    return [...this.kept].sort((a, b) => a.atSec - b.atSec);
  }
}

/** Deletes one clip file. */
export const deleteClipFile = (uri: string) => { try { const f = new File(uri); if (f.exists) f.delete(); } catch { /* gone */ } };

/** Deletes a night's clips folder. */
export const deleteNightClips = (nightId: string) => { try { const d = nightFolder(nightId); if (d.exists) d.delete(); } catch { /* gone */ } };

/** Clips older than seven days go. Runs when the tracker opens. Returns the night ids whose clips were removed. */
export const pruneOldClips = (now = Date.now()): string[] => {
  const removed: string[] = [];
  try {
    const root = clipsFolder();
    if (!root.exists) return removed;
    for (const entry of root.list()) {
      if (!(entry instanceof Directory)) continue;
      const files = entry.list().filter((f): f is File => f instanceof File);
      const newest = Math.max(0, ...files.map((f) => f.modificationTime ?? 0));
      if (!files.length || now - newest > KEEP_DAYS * 86400_000) { entry.delete(); removed.push(entry.name); }
    }
  } catch { /* nothing to prune */ }
  return removed;
};
