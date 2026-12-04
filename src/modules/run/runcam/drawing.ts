// ============================================================================
// Runcam's drawing: the numbers go onto a photo with iStride's own share
// drawing code, run in the shell's hidden page (shell/DrawingHost.tsx), so a
// Runcam picture looks like a share card made in iStride or the main app.
//
//   DRAWING_SCRIPT   what the hidden page runs: the share kit
//                    (shareKit.generated.ts, built from iStride) and the
//                    handler below
//   makeDrawer(ask)  typed calls over the page's ask()
//
// What the handler answers (all JSON):
//   { kind: 'photo', id, data }            remember this photo (base64 JPEG)   → { width, height }
//   { kind: 'card', id, design, mark, … }  the photo with a design over it     → { design, jpeg }
//                                          (mark: what its foot carries; see ShotMark)
//   { kind: 'designs', … }                 every design these numbers can fill → [{ id, name, thumb }]
//   { kind: 'upload', id }                 the photo alone, small enough to add
//                                          to the activity's photos in iStride → a data address
//   { kind: 'forget', id }                 let the photo go                    → true
//   { kind: 'strip', width, height, … }    one second of a clip: the three
//                                          numbers on a dark plate, see-through → a PNG
//   { kind: 'name', width, height }        the EmbraceHealthAI name, see-through → a PNG
//   { kind: 'link', width, height, link }  a share's short link, see-through,
//                                          laid over a finished clip on Share → a PNG
// A picture is always Story size (1080 × 1920), the shape of the camera's photo.
// ============================================================================

import type { ShotDraw } from './numbers';
import { SHARE_ICON, SHARE_KIT } from './shareKit.generated';

/** The design a new shot gets: three numbers in a row, low on the picture. */
export const FIRST_DESIGN = 'trio';
/**
 * What a picture's foot carries (launch Phase 2): "Made with EmbraceHealthAI"
 * and the member's short link. A new shot shows the badge alone; Share and
 * Save to Photos draw it again with what the main app says (sending.ts).
 */
export interface ShotMark { badge: boolean; link: string | null }
export const SHOT_MARK: ShotMark = { badge: true, link: null };
export const NO_MARK: ShotMark = { badge: false, link: null };

/** The longest side of a photo added to an activity (iStride stores photos in the database). */
const UPLOAD_EDGE = 1280;

const HANDLER = `
(function () {
  var K = window.ShareKit;
  var photos = {};
  var icon = null;
  var iconReady = new Promise(function (done) {
    var i = new Image();
    i.onload = function () { icon = i; done(); };
    i.onerror = function () { done(); };
    i.src = ${JSON.stringify(SHARE_ICON)};
  });
  var open = function (src) {
    return new Promise(function (ok, no) {
      var i = new Image();
      i.onload = function () { ok(i); };
      i.onerror = function () { no(new Error('That photo could not be opened.')); };
      i.src = src;
    });
  };
  var known = function (id) {
    var img = photos[id];
    if (!img) throw new Error('photo-missing');
    return img;
  };
  // The activity so far, with the three live numbers first. The whole-activity
  // pace is dropped so a picture never carries two different paces.
  var content = function (m) {
    var c = K.buildActivityContent(m.run, { unit: m.unit, shown: new Set(), words: '', city: null, zones: [] });
    var lead = m.lead || [];
    var taken = { pace: true, speed: true };
    lead.forEach(function (f) { taken[f.key] = true; });
    c.facts = lead.concat(c.facts.filter(function (f) { return !taken[f.key]; }));
    return c;
  };
  var offered = function (c) { return K.activityDesignsFor('card', 'activity', c); };
  // The app's own type (Outfit, Barlow Condensed) is carried inside the kit as
  // text, so nothing is fetched. Every request waits for it, so no picture or
  // strip is drawn in the phone's font by accident. If the page can't load it,
  // or it takes longer than 4 seconds, the phone's font is used: a picture is
  // always made.
  var typeReady = new Promise(function (done) {
    var t = setTimeout(done, 4000);
    var finish = function () { clearTimeout(t); done(); };
    try { K.loadShareFonts().then(finish, finish); } catch (e) { finish(); }
  });
  window.companionHandle = function (m) { return typeReady.then(function () { return handle(m); }); };
  var handle = function (m) {
    if (m.kind === 'photo') {
      return open('data:image/jpeg;base64,' + m.data).then(function (img) {
        photos[m.id] = img;
        return { width: img.naturalWidth, height: img.naturalHeight };
      });
    }
    if (m.kind === 'card') {
      return iconReady.then(function () {
        var img = known(m.id);
        var c = content(m);
        var all = offered(c);
        var d = all.filter(function (g) { return g.id === m.design; })[0] || all[0];
        if (!d) throw new Error('There are no numbers to put on the picture yet.');
        var canvas = document.createElement('canvas');
        K.renderCard(canvas, {
          size: 'story', background: K.BACKGROUNDS[0], photo: img, photoW: img.naturalWidth, photoH: img.naturalHeight,
          design: d, data: c, color: null, font: 'sans', position: 'bottom', icon: icon, mark: m.mark || K.NO_MARK
        });
        return { design: d.id, jpeg: canvas.toDataURL('image/jpeg', 0.9).split(',')[1] };
      });
    }
    if (m.kind === 'designs') {
      var c = content(m);
      return offered(c).map(function (d) {
        var canvas = document.createElement('canvas');
        canvas.width = 360; canvas.height = 236;
        K.renderThumb(canvas, d, c, 'sans');
        return { id: d.id, name: d.name, thumb: canvas.toDataURL('image/png').split(',')[1] };
      });
    }
    if (m.kind === 'upload') {
      var img = known(m.id);
      var k = Math.min(1, ${UPLOAD_EDGE} / Math.max(img.naturalWidth, img.naturalHeight));
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(img.naturalWidth * k); canvas.height = Math.round(img.naturalHeight * k);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.78);
    }
    if (m.kind === 'forget') { delete photos[m.id]; return true; }
    if (m.kind === 'strip') {
      var c = content(m);
      var d = K.DESIGNS.filter(function (g) { return g.id === ${JSON.stringify(FIRST_DESIGN)}; })[0];
      var canvas = document.createElement('canvas');
      K.renderStrip(canvas, { design: d, data: c, font: 'sans', width: m.width, height: m.height });
      return canvas.toDataURL('image/png').split(',')[1];
    }
    if (m.kind === 'name') {
      return iconReady.then(function () {
        var canvas = document.createElement('canvas');
        K.renderBrand(canvas, { width: m.width, height: m.height, icon: icon });
        return canvas.toDataURL('image/png').split(',')[1];
      });
    }
    if (m.kind === 'link') {
      var canvas = document.createElement('canvas');
      K.renderLink(canvas, { width: m.width, height: m.height, link: m.link });
      return canvas.toDataURL('image/png').split(',')[1];
    }
    throw new Error('Unknown request.');
  };
})();`;

// The kit declares `var ShareKit`; it is also put on window, so the handler finds it
// however the page happens to run this text.
export const DRAWING_SCRIPT = `${SHARE_KIT}\nwindow.ShareKit = ShareKit;\n${HANDLER}`;

export interface DesignChoice { id: string; name: string; /** A small PNG of the design, drawn in white, as base64. */ thumb: string }

type Ask = <T>(message: unknown, timeoutMs?: number) => Promise<T>;

export interface Drawer {
  /** Hands the page a photo (base64 JPEG) to draw on. */
  photo: (id: string, data: string) => Promise<{ width: number; height: number }>;
  /** The photo with a design over it, as a base64 JPEG, and the design that was used. */
  card: (id: string, design: string, draw: ShotDraw, mark?: ShotMark) => Promise<{ design: string; jpeg: string }>;
  designs: (draw: ShotDraw) => Promise<DesignChoice[]>;
  /** The photo alone as a data address, small enough to add to the activity. */
  upload: (id: string) => Promise<string>;
  forget: (id: string) => void;
  /** One second of a clip: the numbers on a dark plate, as a see-through base64 PNG of that size. */
  strip: (draw: ShotDraw, width: number, height: number) => Promise<string>;
  /** The EmbraceHealthAI name, as a see-through base64 PNG of that size. */
  name: (width: number, height: number) => Promise<string>;
  /** A share's short link, as a see-through base64 PNG of that size. */
  link: (width: number, height: number, link: string) => Promise<string>;
}

/** True when the page no longer has the photo (it was reloaded, or the shot is from an earlier day). */
export const photoMissing = (e: unknown) => e instanceof Error && e.message.includes('photo-missing');

export const makeDrawer = (ask: Ask): Drawer => ({
  // A photo is a few megabytes of text: give it longer than a drawing.
  photo: (id, data) => ask({ kind: 'photo', id, data }, 30000),
  card: (id, design, draw, mark = SHOT_MARK) => ask({ kind: 'card', id, design, mark, ...draw }),
  designs: (draw) => ask({ kind: 'designs', ...draw }),
  upload: (id) => ask({ kind: 'upload', id }),
  forget: (id) => { void ask({ kind: 'forget', id }).catch(() => undefined); },
  strip: (draw, width, height) => ask({ kind: 'strip', width, height, ...draw }),
  name: (width, height) => ask({ kind: 'name', width, height }),
  link: (width, height, link) => ask({ kind: 'link', width, height, link }),
});
