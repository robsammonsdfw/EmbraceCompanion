// ============================================================================
// Snoring detector — pure maths, no phone code (npm run check:snore tests it).
// ============================================================================
// Raw microphone samples in, the morning report out. Nothing is kept but
// numbers: the audio itself is thrown away a moment after it's measured.
//
// How it decides (version "acoustic-1"):
//   1. Every 50 ms frame: loudness (dB), how much of its energy is low-pitched
//      (60–800 Hz vs 60–4000 Hz) and its spectral centre.
//   2. The room's quiet level is the 20th percentile of the last minute. A
//      frame is "a sound" when it's 6 dB or more above that.
//   3. Sounds are grouped (short dips joined). A sound is snore-like when it
//      lasts 0.25–4 s, most of its energy is low (≥ 55%) and its centre is
//      under 900 Hz.
//   4. Snoring keeps time with breathing. A snore-like sound counts as a snore
//      only when it sits in a run of at least three, 2–10 s apart. Talking, a
//      TV or a car rarely keeps that rhythm.
//   5. Snores closer than 30 s form one snoring period; its length is the
//      "snoring time".
//
// Loudness is "dB above your room's quiet level", not a calibrated decibel
// meter: phones' microphones differ. It can't tell whose snoring it hears.
// It isn't a medical test and never looks for breathing pauses.
// ============================================================================

export const DETECTOR_VERSION = 'acoustic-1';

const FRAME_SEC = 0.05;
const FLOOR_WINDOW_SEC = 60;
const ACTIVE_DB = 6;
const MERGE_GAP_FRAMES = 3;          // dips of up to 150 ms don't end a sound
const SNORE_MIN_SEC = 0.25;
const SNORE_MAX_SEC = 4;
const LOW_RATIO_MIN = 0.55;
const CENTROID_MAX_HZ = 900;
const RHYTHM_MIN_SEC = 2;
const RHYTHM_MAX_SEC = 10;
const RHYTHM_RUN = 3;
const PERIOD_GAP_SEC = 30;
const GAP_SEC = 5;                    // no audio for this long counts as a gap (call, the phone stopping the app)

export type Sound = {
  /** Seconds from the start of the night. */
  start: number;
  end: number;
  /** dB above the room's quiet level. */
  meanDb: number;
  peakDb: number;
  lowRatio: number;
  centroid: number;
  snoreLike: boolean;
};

export type HourRow = { hour: string; monitoredMin: number; snoreMin: number; events: number; avgDb: number | null };

export type NightReport = {
  detectorVersion: string;
  startedAt: string;
  endedAt: string;
  monitoredMin: number;
  gapMin: number;
  snoreMin: number;
  snorePct: number;
  eventCount: number;
  periodCount: number;
  longestEventSec: number;
  avgIntensityDb: number | null;
  peakIntensityDb: number | null;
  intensityBands: { quiet: number; light: number; loud: number; very_loud: number };
  hourly: HourRow[];
  noiseMin: number;
};

// ---- FFT (radix 2, in place) ------------------------------------------------------
const fft = (re: Float64Array, im: Float64Array) => {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k], ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br; im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br; im[i + k + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
};

const pow2 = (n: number) => { let p = 1; while (p < n) p <<= 1; return p; };
const round1 = (n: number) => Math.round(n * 10) / 10;

type Frame = { t: number; db: number; low: number; centroid: number };

/**
 * One night's detector. Feed it samples as they arrive; ask for the report
 * at the end. Memory stays small: a minute of frame levels and the list of
 * sounds (a few thousand short objects for a whole night).
 */
export class SnoreDetector {
  readonly sampleRate: number;
  private readonly frameLen: number;
  private readonly fftLen: number;
  private readonly window: Float64Array;
  private pending: Float32Array;
  private pendingLen = 0;
  private framesDone = 0;
  private recentDb: number[] = [];
  private floorDb = -60;
  private sinceFloor = 0;
  private open: { start: number; last: number; frames: Frame[] } | null = null;
  private quietRun = 0;
  readonly sounds: Sound[] = [];
  /** Seconds of audio actually heard, by second-of-night bucket of 60 s. */
  private heardPerMinute: number[] = [];
  private gaps: { start: number; end: number }[] = [];
  private lastArrival: number | null = null;
  /** Clock time the night began (ms), and where in the night the audio has got to (s). */
  readonly startedAtMs: number;
  private clockSec = 0;

  constructor(sampleRate: number, startedAtMs: number) {
    this.sampleRate = sampleRate;
    this.startedAtMs = startedAtMs;
    this.frameLen = Math.max(64, Math.round(sampleRate * FRAME_SEC));
    this.fftLen = pow2(this.frameLen);
    this.window = new Float64Array(this.frameLen);
    for (let i = 0; i < this.frameLen; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (this.frameLen - 1));
    this.pending = new Float32Array(this.frameLen);
  }

  /** The room's quiet level right now (dB, full scale). */
  get floor() { return this.floorDb; }

  /**
   * Samples as they arrive. `atMs` is the clock time the chunk arrived: a jump
   * of more than 5 s from where the audio had got to is recorded as a gap
   * (the recording stopped for a while) rather than as quiet.
   */
  push(samples: Float32Array, atMs: number = this.startedAtMs + (this.clockSec + samples.length / this.sampleRate) * 1000) {
    const expectedEndSec = (atMs - this.startedAtMs) / 1000;
    const chunkSec = samples.length / this.sampleRate;
    if (this.lastArrival !== null && expectedEndSec - chunkSec - this.clockSec > GAP_SEC) {
      const gapStart = this.clockSec, gapEnd = expectedEndSec - chunkSec;
      this.gaps.push({ start: gapStart, end: gapEnd });
      this.closeSound();
      this.clockSec = gapEnd;
      this.framesDone = Math.round(gapEnd / FRAME_SEC);
      this.pendingLen = 0;
    }
    this.lastArrival = atMs;
    let i = 0;
    while (i < samples.length) {
      const take = Math.min(this.frameLen - this.pendingLen, samples.length - i);
      this.pending.set(samples.subarray(i, i + take), this.pendingLen);
      this.pendingLen += take; i += take;
      if (this.pendingLen === this.frameLen) { this.frame(this.pending); this.pendingLen = 0; }
    }
  }

  private frame(x: Float32Array) {
    const t = this.framesDone * FRAME_SEC;
    this.framesDone += 1;
    this.clockSec = this.framesDone * FRAME_SEC;
    const m = Math.floor(t / 60);
    this.heardPerMinute[m] = (this.heardPerMinute[m] ?? 0) + FRAME_SEC;

    let sum = 0;
    for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
    const db = 10 * Math.log10(sum / x.length + 1e-12);

    // The room's quiet level: 20th percentile of the last minute, refreshed each second.
    this.recentDb.push(db);
    if (this.recentDb.length > FLOOR_WINDOW_SEC / FRAME_SEC) this.recentDb.shift();
    this.sinceFloor += 1;
    if (this.sinceFloor >= 1 / FRAME_SEC || this.recentDb.length < 40) {
      const sorted = [...this.recentDb].sort((a, b) => a - b);
      this.floorDb = sorted[Math.floor(sorted.length * 0.2)];
      this.sinceFloor = 0;
    }

    const above = db - this.floorDb;
    if (above >= ACTIVE_DB) {
      const { low, centroid } = this.spectrum(x);
      const f: Frame = { t, db: above, low, centroid };
      if (!this.open) this.open = { start: t, last: t, frames: [f] };
      else { this.open.frames.push(f); this.open.last = t; }
      this.quietRun = 0;
    } else if (this.open) {
      this.quietRun += 1;
      if (this.quietRun > MERGE_GAP_FRAMES) this.closeSound();
    }
  }

  private spectrum(x: Float32Array) {
    const re = new Float64Array(this.fftLen), im = new Float64Array(this.fftLen);
    for (let i = 0; i < x.length; i++) re[i] = x[i] * this.window[i];
    fft(re, im);
    const hzPerBin = this.sampleRate / this.fftLen;
    let low = 0, all = 0, weighted = 0;
    const top = Math.min(this.fftLen / 2, Math.floor(4000 / hzPerBin));
    for (let k = Math.max(1, Math.floor(60 / hzPerBin)); k <= top; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      all += p; weighted += p * k * hzPerBin;
      if (k * hzPerBin <= 800) low += p;
    }
    return { low: all > 0 ? low / all : 0, centroid: all > 0 ? weighted / all : 0 };
  }

  private closeSound() {
    const o = this.open;
    this.open = null; this.quietRun = 0;
    if (!o) return;
    const end = o.last + FRAME_SEC;
    const n = o.frames.length;
    const meanDb = o.frames.reduce((s, f) => s + f.db, 0) / n;
    const peakDb = Math.max(...o.frames.map((f) => f.db));
    const lowRatio = o.frames.reduce((s, f) => s + f.low, 0) / n;
    const centroid = o.frames.reduce((s, f) => s + f.centroid, 0) / n;
    const dur = end - o.start;
    this.sounds.push({ start: o.start, end, meanDb, peakDb, lowRatio, centroid,
      snoreLike: dur >= SNORE_MIN_SEC && dur <= SNORE_MAX_SEC && lowRatio >= LOW_RATIO_MIN && centroid <= CENTROID_MAX_HZ });
    this.onSound?.(this.sounds[this.sounds.length - 1]);
  }

  /** Called as each sound ends (the recorder uses it to keep the loudest clips). */
  onSound: ((s: Sound) => void) | null = null;

  /** Ends the night and works out the report. `endedAtMs` is the clock time Stop was pressed. */
  finish(endedAtMs: number): NightReport {
    this.closeSound();
    const totalSec = Math.max(this.clockSec, (endedAtMs - this.startedAtMs) / 1000);
    if ((endedAtMs - this.startedAtMs) / 1000 - this.clockSec > GAP_SEC) {
      this.gaps.push({ start: this.clockSec, end: (endedAtMs - this.startedAtMs) / 1000 });
    }
    return buildReport(this.sounds, {
      startedAtMs: this.startedAtMs, endedAtMs, totalSec,
      heardSec: this.heardPerMinute.reduce((s, x) => s + (x ?? 0), 0),
      heardPerMinute: this.heardPerMinute,
    });
  }
}

/** Which snore-like sounds keep breathing time: runs of 3+, 2–10 s apart. */
export const confirmSnores = (sounds: Sound[]): boolean[] => {
  const idx = sounds.map((s, i) => (s.snoreLike ? i : -1)).filter((i) => i >= 0);
  const out = sounds.map(() => false);
  let run: number[] = [];
  const flush = () => { if (run.length >= RHYTHM_RUN) for (const i of run) out[i] = true; run = []; };
  for (const i of idx) {
    if (!run.length) { run = [i]; continue; }
    const gap = sounds[i].start - sounds[run[run.length - 1]].start;
    if (gap >= RHYTHM_MIN_SEC && gap <= RHYTHM_MAX_SEC) run.push(i);
    else if (gap < RHYTHM_MIN_SEC) continue; // a double sound inside one breath: skip it
    else { flush(); run = [i]; }
  }
  flush();
  return out;
};

const band = (db: number) => (db < 10 ? 'light' : db < 20 ? 'loud' : 'very_loud');

/** Pure: sounds → the morning report. */
export const buildReport = (sounds: Sound[], o: { startedAtMs: number; endedAtMs: number; totalSec: number; heardSec: number; heardPerMinute: number[] }): NightReport => {
  const snore = confirmSnores(sounds);
  const snores = sounds.filter((_, i) => snore[i]);
  // Snoring periods: snores closer than 30 s.
  const periods: { start: number; end: number; dbs: number[] }[] = [];
  for (const s of snores) {
    const p = periods[periods.length - 1];
    if (p && s.start - p.end <= PERIOD_GAP_SEC) { p.end = s.end; p.dbs.push(s.meanDb); }
    else periods.push({ start: s.start, end: s.end, dbs: [s.meanDb] });
  }
  const snoreSec = periods.reduce((t, p) => t + (p.end - p.start), 0);
  const monitoredSec = Math.min(o.heardSec, o.totalSec);
  const bands = { quiet: 0, light: 0, loud: 0, very_loud: 0 };
  for (const p of periods) {
    const avg = p.dbs.reduce((a, b) => a + b, 0) / p.dbs.length;
    bands[band(avg)] += (p.end - p.start) / 60;
  }
  bands.quiet = Math.max(0, monitoredSec / 60 - bands.light - bands.loud - bands.very_loud);
  const noiseSec = sounds.filter((_, i) => !snore[i]).reduce((t, s) => t + (s.end - s.start), 0);

  // By clock hour.
  const hours = new Map<number, HourRow & { dbs: number[] }>();
  const hourOf = (sec: number) => { const d = new Date(o.startedAtMs + sec * 1000); d.setUTCMinutes(0, 0, 0); return d.getTime(); };
  o.heardPerMinute.forEach((heard, m) => {
    if (!heard) return;
    const h = hourOf(m * 60);
    const row = hours.get(h) ?? { hour: new Date(h).toISOString(), monitoredMin: 0, snoreMin: 0, events: 0, avgDb: null, dbs: [] };
    row.monitoredMin += heard / 60;
    hours.set(h, row);
  });
  for (const p of periods) {
    // Spread a period across the hours it covers.
    let t = p.start;
    while (t < p.end) {
      const h = hourOf(t);
      const hourEndSec = (h + 3600_000 - o.startedAtMs) / 1000;
      const until = Math.min(p.end, hourEndSec);
      const row = hours.get(h);
      if (row) row.snoreMin += (until - t) / 60;
      t = until;
    }
  }
  for (const s of snores) { const row = hours.get(hourOf(s.start)); if (row) { row.events += 1; row.dbs.push(s.meanDb); } }

  const dbs = snores.map((s) => s.meanDb);
  const peak = snores.length ? Math.max(...snores.map((s) => s.peakDb)) : null;
  const longest = periods.length ? Math.max(...periods.map((p) => p.end - p.start)) : 0;
  const gapMin = Math.max(0, (o.totalSec - monitoredSec) / 60);
  return {
    detectorVersion: DETECTOR_VERSION,
    startedAt: new Date(o.startedAtMs).toISOString(),
    endedAt: new Date(o.endedAtMs).toISOString(),
    monitoredMin: Math.round(monitoredSec / 60),
    gapMin: Math.round(gapMin),
    snoreMin: round1(snoreSec / 60),
    snorePct: monitoredSec > 0 ? round1((snoreSec / monitoredSec) * 100) : 0,
    eventCount: snores.length,
    periodCount: periods.length,
    longestEventSec: Math.round(longest),
    avgIntensityDb: dbs.length ? round1(dbs.reduce((a, b) => a + b, 0) / dbs.length) : null,
    peakIntensityDb: peak === null ? null : round1(peak),
    intensityBands: { quiet: round1(bands.quiet), light: round1(bands.light), loud: round1(bands.loud), very_loud: round1(bands.very_loud) },
    hourly: [...hours.values()].sort((a, b) => a.hour.localeCompare(b.hour)).map(({ dbs: d, ...r }) => ({
      ...r, monitoredMin: Math.round(r.monitoredMin), snoreMin: round1(r.snoreMin), avgDb: d.length ? round1(d.reduce((a, b) => a + b, 0) / d.length) : null,
    })),
    noiseMin: round1(noiseSec / 60),
  };
};

/** Words for a loudness level, for the report. */
export const loudnessWord = (db: number | null) => (db === null ? '—' : db < 10 ? 'Light' : db < 20 ? 'Loud' : 'Very loud');
