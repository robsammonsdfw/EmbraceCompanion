// ============================================================================
// What leaves the phone when a Runcam shot is shared (launch Phase 2,
// EmbraceMacro claude/LAUNCH_PHASE2_SPEC.md §4 and §5).
//
// Share and Save to Photos ask the main app for one short link per shot
// (shell/tracking.ts shareLink, kind 'runcam'), then send:
//   a photo   drawn again with "Made with EmbraceHealthAI" and
//             embracehealth.ai/?s=<token>, as Super Admin › Shares says
//   a clip    the finished clip with the link laid over it, between the
//             numbers and the EmbraceHealthAI name already on it
// If the link can't be made, a photo goes out with no mark and no link, and
// a clip goes out as it is. If anything else goes wrong the shot goes out as
// it is: sharing never fails because of the link.
//
// The files are made in the phone's cache (the phone may clear it) and made
// once per shot and link, so sharing twice doesn't redraw or re-export.
// ============================================================================

import { Directory, File, Paths } from 'expo-file-system';

import { exportClip } from '@/shell/media';
import { shareLink, type ShareLink } from '@/shell/tracking';

import { NO_MARK, type Drawer, type ShotMark } from './drawing';
import { PLAIN, withPhoto } from './make';
import { clipFile, pictureFile, shareFileOf, type Shot } from './shots';

/** The finished clip's size (clips.ts) and where the link sits on it: under the numbers, over the name. */
const CLIP_W = 1080;
const CLIP_H = 1920;
const LINK = { x: 140, y: 1738, width: 800, height: 72 };

const folder = () => {
  const dir = new Directory(Paths.cache, 'runcam-out');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
};

const fresh = (name: string) => {
  const file = new File(folder(), name);
  if (file.exists) file.delete();
  return file;
};

/** One link per shot while it's open: asked for on the first Share or Save, then reused. */
export const linkAsker = () => {
  let ask: Promise<ShareLink | null> | null = null;
  return (): Promise<ShareLink | null> => {
    if (!ask) {
      ask = shareLink('runcam').then((l) => {
        // A failure is tried again on the next tap.
        if (!l) ask = null;
        return l;
      });
    }
    return ask;
  };
};

const markFor = (l: ShareLink | null): ShotMark => (l ? { badge: l.showBadge, link: l.showLink ? l.text : null } : NO_MARK);

/** The photo as it leaves: drawn again with the link (or with no mark). The shot as it is when that can't be done. */
export const outgoingPhoto = async (drawer: Drawer, shot: Shot, link: ShareLink | null): Promise<string> => {
  const plainPath = pictureFile(shot).uri;
  // A photo whose numbers couldn't be drawn is the camera's photo: nothing to draw on.
  if (shot.design === PLAIN) return plainPath;
  const mark = markFor(link);
  const out = new File(folder(), `${shot.id}-${shot.design}-${link?.token ?? 'none'}-${mark.badge ? 'b' : ''}${mark.link ? 'l' : ''}.jpg`);
  if (out.exists) return out.uri;
  try {
    const card = await withPhoto(drawer, shot.id, () => drawer.card(shot.id, shot.design, shot.draw, mark));
    const file = fresh(out.name);
    file.create();
    await file.write(card.jpeg, { encoding: 'base64' });
    return file.uri;
  } catch {
    return plainPath;
  }
};

/**
 * The clip as it leaves: the finished clip with the link laid over it. The
 * clip as it is when there's no link to add, it isn't finished, or the export
 * fails. onProgress gets 0 to 1 while the link is being added.
 */
export const outgoingClip = async (drawer: Drawer, shot: Shot, link: ShareLink | null, onProgress: (fraction: number) => void): Promise<string> => {
  const asIs = shareFileOf(shot).uri;
  if (!link?.showLink || shot.clip?.state !== 'done' || !clipFile(shot.id).exists) return asIs;
  const out = new File(folder(), `${shot.id}-${link.token}.mp4`);
  if (out.exists) return out.uri;
  const png = new File(folder(), `${shot.id}-link.png`);
  try {
    if (png.exists) png.delete();
    png.create();
    await png.write(await drawer.link(LINK.width, LINK.height, link.text), { encoding: 'base64' });
    fresh(out.name);
    const made = await exportClip(
      { input: clipFile(shot.id).uri, output: out.uri, width: CLIP_W, height: CLIP_H, overlays: [{ path: png.uri, startMs: 0, endMs: 10 * 60 * 1000, ...LINK }] },
      onProgress,
    );
    return made.path;
  } catch {
    try { if (out.exists) out.delete(); } catch { /* cache */ }
    return asIs;
  } finally {
    try { if (png.exists) png.delete(); } catch { /* cache */ }
  }
};
