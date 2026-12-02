// ============================================================================
// HRV from the phone's camera (COMPANION_HRV_CHECK.md, in EmbraceMacro docs/)
// ============================================================================
// A fingertip over the back camera and its light: each heartbeat changes how
// much light comes back. The pulse check (src/modules/run/calc/pulse.ts) turns
// that into one average heart rate. HRV needs more: the moment of every single
// beat, because HRV is how much the gap between beats changes from one beat to
// the next. This file finds those moments and works out:
//
//   HRV                 RMSSD in ms: the root mean square of the differences
//                       between one beat-to-beat gap and the next. The measure
//                       watches report, and the one the main app stores as HRV.
//   Resting heart rate  60,000 ÷ the average gap, from the same minute.
//
//   hrvRecorder()            collects the frames of one unbroken minute
//   hrvFromCamera(frames)    the reading, or why there isn't one
//   hrvFromIntervals(rr)     the same sums from beat-to-beat gaps already known
//                            (a chest strap sends these itself)
//
// Pure maths, no phone code: it runs the same in a test as on a phone.
// `npm run check:hrv` runs it on made-up fingertip signals whose true answer
// is known (scripts/checkHrv.mjs). Run it after any change here.
// The shell owns this file. pulse.ts belongs to the iStride session and is not
// changed.
//
// NOT YET CHECKED ON A PHONE. The limits below are sensible starting points.
// They want checking against a chest strap on a real phone before release.
// ============================================================================

/** How long the member holds still. A one-minute RMSSD is the shortest that is steady. */
export const HRV_SECONDS = 60;

/** The fingertip may leave the lens this long without the minute starting again. */
const LIFT_MS = 1000;

// ---- Limits (starting points) -----------------------------------------------
/** Left off the start: the finger settling and the camera adjusting to it. */
const SETTLE_MS = 2500;
/** Left off the end, where the filter has nothing ahead of it to work with. */
const TAIL_MS = 500;
/** The pulse band: 0.7 to 3.5 a second is 42 to 210 beats a minute. */
const BAND_LOW_HZ = 0.7;
const BAND_HIGH_HZ = 3.5;
/** A gap between beats outside this isn't a heartbeat at rest. */
const RR_MIN_MS = 300;
const RR_MAX_MS = 2000;
/** A gap this far from the ones around it is a missed or made-up beat. */
const RR_OFF_MEDIAN = 0.2;
/**
 * A beat was disturbed (a finger moving or pressing harder) when it is shaped
 * less like the others than this, or rises much less or much more than the
 * beats around it. Undisturbed beats stay above 0.95 alike, and between 0.6
 * and 1.5 of their neighbours' rise, up to the most camera noise allowed.
 */
const BEAT_ALIKE_MIN = 0.95;
const BEAT_RISE_MIN = 0.6;
const BEAT_RISE_MAX = 1.5;
/** Frames this far apart leave a hole no beat can be timed across. */
const FRAME_GAP_MS = 120;
/** Nothing is saved unless the reading passes all of these. */
const MIN_CLEAN_GAPS = 35;
const MIN_PAIRS = 30;
const MAX_DROPPED = 0.1;
const MIN_PULSE_STRENGTH = 0.25;
/**
 * Camera noise reads as HRV that isn't there, so it is reckoned and taken off
 * (see fromChannel). The signal counts as too faint when the noise would have
 * added more than 8 ms and more than 0.4 of the number itself, or more than
 * 20 ms whatever the number: past that the correction is a guess. It is also
 * too faint when less than 3 ms is left once the noise is off: that can't be
 * told from no HRV at all, and 3 ms is the least the main app accepts.
 */
const NOISE_OK_MS = 8;
const NOISE_OK_SHARE = 0.4;
const NOISE_MAX_MS = 20;
const HRV_MIN_MS = 3;
/**
 * Camera noise to HRV: the ms of made-up HRV added per ms of (noise left in
 * the pulse band ÷ how fast the signal climbs where a beat is timed). In
 * theory about 3 (√6 for a difference of differences, times √1.5 for timing
 * halfway up a rise whose top and bottom are noisy too); 2.8 is what the
 * made-up signals in scripts/checkHrv.mjs give.
 */
const NOISE_TO_RMSSD = 2.8;

/** The fine grid beats are timed on. */
const FINE_HZ = 240;

/** One camera frame: the average colour of the middle of the picture. */
export type HrvFrame = {
  /** When the app received it: the phone's clock, in ms. */
  at: number;
  /**
   * When the camera took it: the camera's own clock, as the camera gives it
   * (seconds on iPhone, billionths of a second on Android). 0 when unknown.
   */
  taken: number;
  red: number;
  green: number;
};

/**
 * Which clock the frames were timed by. 'camera' is the camera's own, which is
 * what HRV wants. 'arrival' is when each frame reached the app, used only when
 * the camera's times make no sense: it wobbles by a few ms, which adds noise.
 */
export type HrvClock = 'camera' | 'arrival';

export type HrvReading = {
  /** HRV: RMSSD in ms, to 1 decimal, with the camera's own noise taken off. */
  rmssd: number;
  /** RMSSD as first worked out, before the noise was taken off. */
  rawRmssd: number;
  /** How many ms of that the camera's noise is reckoned to have added. */
  noiseMs: number;
  /** Beats a minute over the same minute, a whole number. */
  restingHr: number;
  /** Beats found. */
  beats: number;
  /** Beat-to-beat gaps kept. */
  gaps: number;
  /** The share of gaps thrown out, 0 to 1. */
  dropped: number;
  /** How alike the beats were, 0 to 1. */
  alike: number;
  /** Seconds of signal used. */
  seconds: number;
  /** Which colour carried the pulse better. */
  channel: 'red' | 'green';
};

/**
 * Why there is no reading.
 *   short     not enough signal was collected
 *   no-pulse  no steady pulse in it (lens not covered, or far too much movement)
 *   unsteady  a pulse, but too many beats were disturbed to trust the number
 *   faint     a steady pulse, but too small against the camera's noise to time
 */
export type HrvProblem = 'short' | 'no-pulse' | 'unsteady' | 'faint';

type Outcome =
  | { ok: true; reading: HrvReading }
  | { ok: false; why: HrvProblem; beats: number; gaps: number; dropped: number; alike: number; noiseMs: number };

/** The reading or the problem, with how the frames came: frames a second, and which clock. */
export type HrvResult = Outcome & { fps: number; clock: HrvClock };

const fail = (why: HrvProblem, more: Partial<{ beats: number; gaps: number; dropped: number; alike: number; noiseMs: number }> = {}): Outcome =>
  ({ ok: false, why, beats: 0, gaps: 0, dropped: 1, alike: 0, noiseMs: 0, ...more });

// ---- Collecting the minute -----------------------------------------------------

/**
 * Collects the frames of one unbroken minute.
 *
 * The minute starts with the first frame that has the fingertip over the lens.
 * If the fingertip comes off for more than a second, everything so far is
 * thrown away and the minute starts again with the next covered frame: HRV
 * compares each beat with the next, so a break can't be patched over. A
 * shorter slip stays in, and the beats it spoils are thrown out by the sums.
 *
 *   add(frame, covered)   returns { seconds, startedAgain, full }
 *                           seconds       of the minute collected so far
 *                           startedAgain  this frame threw the minute away
 *                           full          the minute is complete: stop adding
 *   frames()              the minute collected so far
 */
export const hrvRecorder = () => {
  let kept: HrvFrame[] = [];
  let lastCovered = 0;
  return {
    add(frame: HrvFrame, covered: boolean): { seconds: number; startedAgain: boolean; full: boolean } {
      let startedAgain = false;
      if (covered) lastCovered = frame.at;
      else if (kept.length && frame.at - lastCovered > LIFT_MS) {
        kept = [];
        startedAgain = true;
      }
      if (covered || kept.length) kept.push(frame);
      const seconds = kept.length ? (frame.at - kept[0].at) / 1000 : 0;
      return { seconds, startedAgain, full: seconds >= HRV_SECONDS };
    },
    frames: (): HrvFrame[] => kept,
  };
};

// ---- Small tools -------------------------------------------------------------

const median = (values: number[]): number => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Irregular frame times onto an even grid, by straight lines between frames. */
const evenly = (t: number[], v: number[], hz: number): number[] => {
  const n = Math.floor(((t[t.length - 1] - t[0]) / 1000) * hz) + 1;
  const out = new Array<number>(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const at = t[0] + (i * 1000) / hz;
    while (j < t.length - 2 && t[j + 1] < at) j++;
    const span = t[j + 1] - t[j] || 1;
    const f = Math.min(1, Math.max(0, (at - t[j]) / span));
    out[i] = v[j] + (v[j + 1] - v[j]) * f;
  }
  return out;
};

type Biquad = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** A second-order Butterworth low-pass or high-pass. */
const butter = (kind: 'low' | 'high', cutoffHz: number, hz: number): Biquad => {
  const w = (2 * Math.PI * cutoffHz) / hz;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / Math.SQRT2;
  const a0 = 1 + alpha;
  const edge = kind === 'low' ? (1 - cos) / 2 : (1 + cos) / 2;
  return { b0: edge / a0, b1: (kind === 'low' ? 1 - cos : -(1 + cos)) / a0, b2: edge / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
};

const run = (x: number[], f: Biquad): number[] => {
  const y = new Array<number>(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = f.b0 * x[i] + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
};

/**
 * The filter run forwards then backwards, so a beat isn't moved in time. The
 * ends are padded with a mirror image so the filter doesn't ring at the edges.
 */
const bothWays = (x: number[], f: Biquad, pad: number): number[] => {
  const n = x.length;
  const p = Math.min(pad, n - 1);
  const padded = new Array<number>(n + 2 * p);
  for (let i = 0; i < p; i++) {
    padded[i] = 2 * x[0] - x[p - i];
    padded[n + p + i] = 2 * x[n - 1] - x[n - 2 - i];
  }
  for (let i = 0; i < n; i++) padded[p + i] = x[i];
  const back = run(run(padded, f).reverse(), f).reverse();
  return back.slice(p, p + n);
};

/** The pulse band only: slow drift (breathing, pressure) and fast noise removed. */
const pulseBand = (x: number[], hz: number): number[] => {
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const centred = x.map((v) => v - mean);
  const pad = Math.round(hz * 3);
  return bothWays(bothWays(centred, butter('high', BAND_LOW_HZ, hz), pad), butter('low', BAND_HIGH_HZ, hz), pad);
};

/**
 * How much of the camera's frame-to-frame noise is left after pulseBand: the
 * share of its power that gets through, found by sending one lone spike in.
 */
const bandShare = (hz: number): number => {
  const spike = new Array<number>(Math.round(hz * 20)).fill(0);
  spike[spike.length >> 1] = 1;
  return pulseBand(spike, hz).reduce((a, b) => a + b * b, 0);
};

/**
 * The camera's frame-to-frame noise, in the same units as the samples.
 *
 * The pulse changes slowly next to the frame rate, so across five frames in a
 * row it is very nearly a smooth curve, and the fourth difference of a smooth
 * curve is close to nothing. What is left is noise. The middle value is used,
 * so a bump from a moving finger doesn't count as noise.
 */
const frameNoise = (t: number[], v: number[], frame: number): number => {
  const fourth: number[] = [];
  for (let i = 2; i + 2 < v.length; i++) {
    if (t[i + 2] - t[i - 2] > 4 * frame * 1.3) continue; // a hole in the frames
    fourth.push(v[i - 2] - 4 * v[i - 1] + 6 * v[i] - 4 * v[i + 1] + v[i + 2]);
  }
  if (fourth.length < 30) return 0;
  const mid = median(fourth);
  // 1.4826 turns a middle distance into a standard deviation; a fourth
  // difference of pure noise is √70 times the noise.
  return (1.4826 * median(fourth.map((d) => Math.abs(d - mid)))) / Math.sqrt(70);
};

/**
 * How long one beat lasts on average, in samples, and how strongly the signal
 * repeats at that length (0 to 1). The same idea as the pulse check: the
 * signal is compared with itself moved along by every plausible beat length.
 */
const beatLength = (x: number[], hz: number): { lag: number; strength: number } | null => {
  const n = x.length;
  const energy = x.reduce((a, b) => a + b * b, 0);
  if (energy <= 0) return null;
  const minLag = Math.floor((RR_MIN_MS / 1000) * hz);
  const maxLag = Math.min(n - 1, Math.ceil(1.5 * hz));
  const corr: number[] = [];
  let best = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < n; i++) sum += x[i] * x[i + lag];
    const c = sum / energy;
    corr.push(c);
    if (c > best) best = c;
  }
  if (best <= 0) return null;
  // The first clear rise, not the tallest: a beat also repeats at twice its length.
  for (let k = 1; k < corr.length - 1; k++) {
    if (corr[k] >= corr[k - 1] && corr[k] >= corr[k + 1] && corr[k] >= 0.85 * best) {
      return { lag: minLag + k, strength: corr[k] };
    }
  }
  return null;
};

/** A smooth curve through the even grid, read at `factor` times as many points. */
const finer = (x: number[], factor: number): number[] => {
  const n = x.length;
  const out = new Array<number>((n - 1) * factor + 1);
  for (let i = 0; i < n - 1; i++) {
    const p0 = x[Math.max(0, i - 1)], p1 = x[i], p2 = x[i + 1], p3 = x[Math.min(n - 1, i + 2)];
    for (let k = 0; k < factor; k++) {
      const u = k / factor;
      out[i * factor + k] = 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
    }
  }
  out[(n - 1) * factor] = x[n - 1];
  return out;
};

// ---- Beats ---------------------------------------------------------------------

/**
 * The moment of each beat, in fine-grid samples (fractions allowed).
 *
 * `y` rises with each pulse. Each beat is first found by its crest: the
 * tallest point with no taller one within 0.6 of a beat either side. A crest
 * is rounded, so it is a poor place to time from. The beat is timed halfway up
 * the rise before it instead, where the signal is steepest and noise moves the
 * moment least. `climb` is how much the signal rises in one sample there,
 * which follows the size of the beat.
 */
const beatMoments = (y: number[], beat: number): { at: number[]; climb: number[] } => {
  const crests: number[] = [];
  for (let i = 1; i < y.length - 1; i++) if (y[i] > 0 && y[i] > y[i - 1] && y[i] >= y[i + 1]) crests.push(i);
  const apart = 0.6 * beat;
  const taken: number[] = [];
  for (const c of [...crests].sort((a, b) => y[b] - y[a])) {
    if (taken.every((k) => Math.abs(k - c) >= apart)) taken.push(c);
  }
  taken.sort((a, b) => a - b);
  const typical = median(taken.map((c) => y[c]));
  const kept = taken.filter((c) => y[c] >= 0.3 * typical);

  const at: number[] = [];
  const climb: number[] = [];
  let before = -1;
  for (const c of kept) {
    // The lowest point of the dip before this crest.
    const from = Math.max(before + 1, Math.round(c - 0.7 * beat), 0);
    let dip = c;
    for (let i = c; i >= from; i--) if (y[i] < y[dip]) dip = i;
    before = c;
    // No dip, or the recording starts partway up this rise: it can't be timed.
    if (dip === c || dip === 0) continue;
    const half = (y[dip] + y[c]) / 2;
    let i = c;
    while (i > dip && y[i - 1] >= half) i--;
    if (i <= dip) continue;
    const step = y[i] - y[i - 1];
    at.push(i - 1 + (step > 0 ? (half - y[i - 1]) / step : 0));
    climb.push(step);
  }
  return { at, climb };
};

/**
 * How like the average beat each beat is (1 is identical). A beat that was
 * disturbed, by a finger moving or pressing harder, has a different shape.
 */
const alikeness = (y: number[], at: number[], beat: number): number[] => {
  const back = Math.round(0.3 * beat);
  const ahead = Math.round(0.5 * beat);
  const width = back + ahead + 1;
  const shapes: (number[] | null)[] = at.map((m) => {
    const centre = Math.round(m);
    if (centre - back < 0 || centre + ahead >= y.length) return null;
    const w = y.slice(centre - back, centre + ahead + 1);
    const mean = w.reduce((a, b) => a + b, 0) / width;
    let norm = 0;
    for (let i = 0; i < width; i++) { w[i] -= mean; norm += w[i] * w[i]; }
    norm = Math.sqrt(norm) || 1;
    return w.map((v) => v / norm);
  });
  const whole = shapes.filter((s): s is number[] => s !== null);
  if (whole.length < 3) return at.map(() => 0);
  // The middle value at each point, so a few disturbed beats don't bend the average.
  const average = new Array<number>(width);
  for (let i = 0; i < width; i++) average[i] = median(whole.map((s) => s[i]));
  const norm = Math.sqrt(average.reduce((a, b) => a + b * b, 0)) || 1;
  // A beat cut off by the start or end of the recording can't be compared; it
  // is neither counted as alike nor as disturbed.
  return shapes.map((s) => (s ? s.reduce((sum, v, i) => sum + (v * average[i]) / norm, 0) : Number.NaN));
};

// ---- The sums --------------------------------------------------------------------

type Sums = { rmssd: number; restingHr: number; gaps: number; pairs: number; dropped: number };

/**
 * RMSSD and heart rate from beat-to-beat gaps (ms). `usable[i]` false marks a
 * gap already known to be bad. A gap is also thrown out when it is outside
 * 300 to 2000 ms, or more than 20% from the middle value of the gaps around
 * it. Nothing is ever filled in: a difference is only taken between two kept
 * gaps that are next to each other.
 */
const sums = (rr: number[], usable?: boolean[]): Sums | null => {
  if (!rr.length) return null;
  const keep = rr.map((v, i) => (usable ? usable[i] : true) && v >= RR_MIN_MS && v <= RR_MAX_MS);
  const inRange = rr.map((v) => v >= RR_MIN_MS && v <= RR_MAX_MS);
  for (let i = 0; i < rr.length; i++) {
    if (!keep[i]) continue;
    const around: number[] = [];
    for (let k = Math.max(0, i - 5); k <= Math.min(rr.length - 1, i + 5); k++) if (inRange[k]) around.push(rr[k]);
    const mid = median(around);
    if (Math.abs(rr[i] - mid) > RR_OFF_MEDIAN * mid) keep[i] = false;
  }
  const kept = rr.filter((_, i) => keep[i]);
  if (!kept.length) return null;
  let squares = 0;
  let pairs = 0;
  for (let i = 0; i + 1 < rr.length; i++) {
    if (!keep[i] || !keep[i + 1]) continue;
    const d = rr[i + 1] - rr[i];
    squares += d * d;
    pairs++;
  }
  const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
  return {
    rmssd: pairs ? Math.sqrt(squares / pairs) : 0,
    restingHr: 60000 / mean,
    gaps: kept.length,
    pairs,
    dropped: 1 - kept.length / rr.length,
  };
};

const passes = (s: Sums) => s.gaps >= MIN_CLEAN_GAPS && s.pairs >= MIN_PAIRS && s.dropped <= MAX_DROPPED;

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * HRV and resting heart rate from beat-to-beat gaps that are already known, in
 * ms: a chest strap sends these itself. Null when there are too few clean ones.
 */
export const hrvFromIntervals = (rr: number[]): { rmssd: number; restingHr: number; gaps: number; dropped: number } | null => {
  const s = sums(rr);
  if (!s || !passes(s)) return null;
  return { rmssd: round1(s.rmssd), restingHr: Math.round(s.restingHr), gaps: s.gaps, dropped: s.dropped };
};

type Tried = { result: Outcome; strength: number };

const fromChannel = (t: number[], v: number[], channel: 'red' | 'green', hz: number, frame: number, holes: [number, number][]): Tried => {
  // More blood under the fingertip lets less light back, so the picture gets
  // darker with each pulse. Turned over, the signal rises with each pulse.
  const band = pulseBand(evenly(t, v, hz), hz).map((x) => -x);
  const from = Math.round((SETTLE_MS / 1000) * hz);
  const to = band.length - Math.round((TAIL_MS / 1000) * hz);
  const used = band.slice(from, to);
  const seconds = used.length / hz;
  if (seconds < HRV_SECONDS * 0.75) return { result: fail('short'), strength: 0 };

  const length = beatLength(used, hz);
  if (!length || length.strength < MIN_PULSE_STRENGTH) return { result: fail('no-pulse'), strength: length?.strength ?? 0 };

  const factor = Math.round(FINE_HZ / hz);
  const fine = finer(used, factor);
  const fineHz = hz * factor;
  const { at, climb } = beatMoments(fine, length.lag * factor);
  if (at.length < 3) return { result: fail('no-pulse'), strength: length.strength };

  // Camera noise moves each beat's moment a little, and that reads as HRV that
  // isn't there: a lot of it next to a small HRV. How much: the noise left in
  // the pulse band, over how fast the signal climbs where a beat is timed (per
  // second), times NOISE_TO_RMSSD.
  const noiseInBand = frameNoise(t, v, frame) * Math.sqrt((bandShare(hz) * hz * frame) / 1000);
  const climbing = median(climb) * fineHz;
  const noiseMs = climbing > 0 ? (NOISE_TO_RMSSD * 1000 * noiseInBand) / climbing : Infinity;

  const alike = alikeness(fine, at, length.lag * factor);
  const typicalAlike = median(alike.filter((a) => !Number.isNaN(a)));
  const disturbed = alike.map((a, i) => {
    const around = median(climb.slice(Math.max(0, i - 5), i + 6));
    const rise = around > 0 ? climb[i] / around : 0;
    return (!Number.isNaN(a) && a < BEAT_ALIKE_MIN) || rise < BEAT_RISE_MIN || rise > BEAT_RISE_MAX;
  });

  // Beat moments in ms on the frames' own clock, to match them with any holes.
  const startMs = t[0] + SETTLE_MS;
  const ms = at.map((m) => startMs + (m * 1000) / fineHz);
  const rr: number[] = [];
  const usable: boolean[] = [];
  for (let i = 0; i + 1 < ms.length; i++) {
    rr.push(ms[i + 1] - ms[i]);
    const holed = holes.some(([a, b]) => a < ms[i + 1] && b > ms[i]);
    usable.push(!disturbed[i] && !disturbed[i + 1] && !holed);
  }
  const s = sums(rr, usable);
  const more = { beats: at.length, gaps: s?.gaps ?? 0, dropped: s?.dropped ?? 1, alike: typicalAlike, noiseMs };
  if (!s || !passes(s)) return { result: fail('unsteady', more), strength: length.strength };
  // Noise and real HRV add as squares, so the noise comes off as squares.
  const rmssd = Math.sqrt(Math.max(0, s.rmssd * s.rmssd - noiseMs * noiseMs));
  if (noiseMs > NOISE_MAX_MS || noiseMs > Math.max(NOISE_OK_MS, NOISE_OK_SHARE * s.rmssd) || rmssd < HRV_MIN_MS) {
    return { result: fail('faint', more), strength: length.strength };
  }
  return {
    result: {
      ok: true,
      reading: {
        rmssd: round1(rmssd),
        rawRmssd: round1(s.rmssd),
        noiseMs: round1(noiseMs),
        restingHr: Math.round(s.restingHr),
        beats: at.length,
        gaps: s.gaps,
        dropped: s.dropped,
        alike: typicalAlike,
        seconds: Math.round(seconds),
        channel,
      },
    },
    strength: length.strength,
  };
};

/**
 * Each frame's time in ms from the first, and which clock it came from.
 *
 * The camera's own times are used when they make sense. Their unit differs by
 * phone (seconds on iPhone, billionths of a second on Android), so the unit is
 * found by trying each and keeping the one that spans the same length of time
 * as the phone's clock says the frames took to arrive.
 */
const frameTimes = (frames: HrvFrame[]): { t: number[]; clock: HrvClock } => {
  const first = frames[0];
  const last = frames[frames.length - 1];
  const span = last.at - first.at;
  const taken = last.taken - first.taken;
  if (span > 0 && taken > 0) {
    for (const toMs of [1000, 1, 1e-3, 1e-6]) {
      const ratio = (taken * toMs) / span;
      if (ratio > 0.9 && ratio < 1.1) return { t: frames.map((f) => (f.taken - first.taken) * toMs), clock: 'camera' };
    }
  }
  return { t: frames.map((f) => f.at - first.at), clock: 'arrival' };
};

/**
 * The reading from one minute of camera frames taken with the lens covered, in
 * the order they were taken.
 */
export const hrvFromCamera = (frames: HrvFrame[]): HrvResult => {
  if (frames.length < 100) return { ...fail('short'), fps: 0, clock: 'arrival' };
  const timed = frameTimes(frames);
  // Frames that don't come after the one before (two that arrived in the same
  // millisecond) are left out.
  const t: number[] = [];
  const red: number[] = [];
  const green: number[] = [];
  const steps: number[] = [];
  const holes: [number, number][] = [];
  for (let i = 0; i < frames.length; i++) {
    const last = t.length ? t[t.length - 1] : -1;
    if (timed.t[i] <= last) continue;
    if (t.length) {
      steps.push(timed.t[i] - last);
      if (timed.t[i] - last > FRAME_GAP_MS) holes.push([last, timed.t[i]]);
    }
    t.push(timed.t[i]);
    red.push(frames[i].red);
    green.push(frames[i].green);
  }
  const frame = median(steps);
  const how = { fps: frame > 0 ? Math.round(1000 / frame) : 0, clock: timed.clock };
  // Slower than 20 frames a second can't time a beat.
  if (t.length < 100 || frame > 50) return { ...fail('short'), ...how };
  // The even grid matches the camera: 60 a second when it delivers that, else 30.
  const hz = frame < 20 ? 60 : 30;

  const r = fromChannel(t, red, 'red', hz, frame, holes);
  const g = fromChannel(t, green, 'green', hz, frame, holes);
  // Red usually carries the pulse, but on some phones the light is bright
  // enough to wash red out completely, and green carries it instead. When both
  // give a reading, the one with less noise in it is kept.
  let best: Outcome;
  if (r.result.ok && g.result.ok) best = g.result.reading.noiseMs < r.result.reading.noiseMs ? g.result : r.result;
  else if (r.result.ok !== g.result.ok) best = r.result.ok ? r.result : g.result;
  else best = g.strength > r.strength ? g.result : r.result;
  return { ...best, ...how };
};
