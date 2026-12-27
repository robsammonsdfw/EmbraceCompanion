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
//
// Version "acoustic-2" (Dec 16, 2026) adds, from the same sounds:
//   6. A minute-by-minute timeline: each minute's band (quiet, light, loud,
//      very loud, other noise, or not heard) and its loudness.
//   7. Breathing: the rate is 60 ÷ the median time between breaths in rhythmic
//      runs. An interruption is a silence of 10–60 s inside snoring, ended by a
//      sound louder than the run before it. The member sees a word (steady,
//      some or many interruptions); the per-hour count goes to the team for
//      referrals. It isn't a medical test and never names a condition.
// ============================================================================

export const DETECTOR_VERSION = 'acoustic-3';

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
const PAUSE_MIN_SEC = 10;             // a breathing interruption: silence this long inside snoring…
const PAUSE_MAX_SEC = 60;             // …but not longer (that's just the snoring stopping)
const PAUSE_LOUDER_DB = 3;            // …ended by a sound at least this much louder than the run before it
const NOISE_MIN_SEC = 5;              // a minute with this much non-snore sound is "other noise"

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

export type BreathSeries = { rate: (number | null)[]; flow: number[]; disturb: number[] };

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
  /** One entry per minute of the night. band: -1 not heard, 0 quiet, 1 light, 2 loud, 3 very loud, 4 other noise. db: loudness above the room. */
  timeline: { band: number[]; db: number[] };
  breathing: {
    rateBrpm: number | null; steadyPct: number | null; interruptions: number;
    /** Across the night (acoustic-3): rate per 10 minutes, a band per minute (-1 not heard, 0 normal, 1 reduced, 2 low), disturbances per hour. */
    series?: BreathSeries;
  };
  /** Seconds from the start of each snoring period, for the player. */
  periods: { start: number; end: number; band: 1 | 2 | 3 }[];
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

  /** Where in the night the audio has got to (s). */
  get nowSec() { return this.clockSec; }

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
/**
 * Pure: is the sleeper stirring right now? Used by the smart wake-up window.
 * Looks at the last STIR_LOOK_SEC: rolling over, sitting up or talking makes sound
 * that isn't the even rhythm of breathing or snoring. Stirring when, in that time,
 * there's a sound longer than snoring ever lasts, or 3+ sounds (at least
 * STIR_MIN_SOUND_SEC of sound) whose gaps aren't a breathing rhythm.
 * Never run on a phone: every limit here is a starting point.
 */
const STIR_LOOK_SEC = 60;
const STIR_MIN_SOUND_SEC = 2.5;
export const isStirring = (sounds: Sound[], nowSec: number): boolean => {
  const recent = sounds.filter((x) => x.end > nowSec - STIR_LOOK_SEC);
  if (recent.some((x) => x.end - x.start > SNORE_MAX_SEC)) return true;
  if (recent.length < 3) return false;
  if (recent.reduce((t, x) => t + (x.end - x.start), 0) < STIR_MIN_SOUND_SEC) return false;
  const gaps: number[] = [];
  for (let i = 1; i < recent.length; i++) gaps.push(recent[i].start - recent[i - 1].start);
  const m = medianOf(gaps);
  const even = m !== null && m >= RHYTHM_MIN_SEC && m <= RHYTHM_MAX_SEC && gaps.filter((g) => Math.abs(g - m) <= m * 0.3).length >= gaps.length * 0.7;
  return !even;
};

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
const bandCode = (db: number): 1 | 2 | 3 => (db < 10 ? 1 : db < 20 ? 2 : 3);
const medianOf = (xs: number[]) => { if (!xs.length) return null; const a = [...xs].sort((p, q) => p - q); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** Pure: breathing rate from rhythmic runs, and interruptions inside snoring. */
export const breathingFrom = (sounds: Sound[], snore: boolean[], monitoredSec: number) => {
  // Rate: gaps of 2–10 s between consecutive sounds, in runs of 4+ such gaps.
  const gaps: number[] = [];
  let run: number[] = [];
  const flush = () => { if (run.length >= 4) gaps.push(...run); run = []; };
  for (let i = 1; i < sounds.length; i++) {
    const g = sounds[i].start - sounds[i - 1].start;
    if (g >= RHYTHM_MIN_SEC && g <= RHYTHM_MAX_SEC) run.push(g); else flush();
  }
  flush();
  const med = medianOf(gaps);
  const rateBrpm = med ? round1(60 / med) : null;
  // Interruptions: between two snores, 10–60 s of silence, ended by a louder sound.
  const idx = snore.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
  let interruptions = 0, pauseSec = 0;
  const pauses: { start: number; end: number; confirmed: boolean }[] = [];
  for (let k = 1; k < idx.length; k++) {
    const a = sounds[idx[k - 1]], b = sounds[idx[k]];
    const silence = b.start - a.end;
    if (silence < PAUSE_MIN_SEC || silence > PAUSE_MAX_SEC) continue;
    const before = idx.slice(Math.max(0, k - 4), k).map((j) => sounds[j].meanDb);
    const ref = before.reduce((x, y) => x + y, 0) / before.length;
    // Nothing else heard in the silence (a sound in between means breathing went on, just quietly).
    const quiet = !sounds.some((s) => s.start > a.end && s.start < b.start);
    if (!quiet) continue;
    const confirmed = b.peakDb >= ref + PAUSE_LOUDER_DB;
    pauses.push({ start: a.end, end: b.start, confirmed });
    if (confirmed) { interruptions += 1; pauseSec += silence; }
  }
  const snoreSpan = idx.length ? sounds[idx[idx.length - 1]].end - sounds[idx[0]].start : 0;
  const steadyPct = monitoredSec > 0 && rateBrpm !== null ? Math.max(0, Math.min(100, Math.round(100 * (1 - pauseSec / Math.max(600, snoreSpan))))) : null;
  return { rateBrpm, steadyPct, interruptions, pauses };
};

/**
 * Pure: breathing across the night, for the charts.
 *  - rate: breaths a minute per 10 minutes, from rhythmic runs in that stretch (4+ gaps), else null.
 *  - flow: per minute, -1 not heard, 2 low (a confirmed interruption), 1 reduced (a pause in the
 *    breathing sounds without the louder breath after it), 0 normal.
 *  - disturb: confirmed interruptions in each hour from the start of the night.
 */
export const breathingSeries = (sounds: Sound[], pauses: { start: number; end: number; confirmed: boolean }[], minutes: number, heardPerMinute: number[]): BreathSeries => {
  const buckets = Math.ceil(minutes / 10);
  const gapsIn: number[][] = Array.from({ length: buckets }, () => []);
  let run: { at: number; gap: number }[] = [];
  const flush = () => { if (run.length >= 4) for (const g of run) { const b = Math.floor(g.at / 600); if (b < buckets) gapsIn[b].push(g.gap); } run = []; };
  for (let i = 1; i < sounds.length; i++) {
    const g = sounds[i].start - sounds[i - 1].start;
    if (g >= RHYTHM_MIN_SEC && g <= RHYTHM_MAX_SEC) run.push({ at: sounds[i].start, gap: g }); else flush();
  }
  flush();
  const rate = gapsIn.map((g) => { if (g.length < 4) return null; const m = medianOf(g); return m ? round1(60 / m) : null; });
  const flow: number[] = [];
  for (let m = 0; m < minutes; m++) {
    if ((heardPerMinute[m] ?? 0) < 20) { flow.push(-1); continue; }
    const from = m * 60, to = from + 60;
    const over = pauses.filter((p) => p.start < to && p.end > from);
    flow.push(over.some((p) => p.confirmed) ? 2 : over.length ? 1 : 0);
  }
  const hours = Math.ceil(minutes / 60);
  const disturb = new Array(hours).fill(0);
  for (const p of pauses) if (p.confirmed) { const h = Math.floor(p.end / 3600); if (h < hours) disturb[h] += 1; }
  return { rate, flow, disturb };
};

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

  // Minute by minute.
  const minutes = Math.min(900, Math.ceil(o.totalSec / 60));
  const tBand: number[] = [], tDb: number[] = [];
  const noiseSecIn: number[] = new Array(minutes).fill(0);
  sounds.forEach((s, i) => { if (!snore[i]) { const m = Math.floor(s.start / 60); if (m < minutes) noiseSecIn[m] += s.end - s.start; } });
  const periodBand = periods.map((p) => { const avg = p.dbs.reduce((a, b) => a + b, 0) / p.dbs.length; return { start: p.start, end: p.end, band: bandCode(avg), db: avg }; });
  for (let m = 0; m < minutes; m++) {
    const heard = o.heardPerMinute[m] ?? 0;
    if (heard < 20) { tBand.push(-1); tDb.push(0); continue; }
    const from = m * 60, to = from + 60;
    const over = periodBand.filter((p) => p.start < to && p.end > from);
    if (over.length) {
      const top = over.reduce((a, b) => (b.band > a.band ? b : a));
      tBand.push(top.band); tDb.push(round1(Math.max(...over.map((p) => p.db))));
    } else if (noiseSecIn[m] >= NOISE_MIN_SEC) { tBand.push(4); tDb.push(0); }
    else { tBand.push(0); tDb.push(0); }
  }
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
    timeline: { band: tBand, db: tDb },
    breathing: (() => {
      const b = breathingFrom(sounds, snore, monitoredSec);
      return { rateBrpm: b.rateBrpm, steadyPct: b.steadyPct, interruptions: b.interruptions, series: breathingSeries(sounds, b.pauses, minutes, o.heardPerMinute) };
    })(),
    periods: periodBand.map((p) => ({ start: Math.round(p.start), end: Math.round(p.end), band: p.band })),
  };
};

/** Pure: the Snore Index, 0–100 — light, loud and very loud minutes weighted 1, 2, 3, per minute listened. Same as the server. */
export const snoreIndex = (b: { light: number; loud: number; very_loud: number }, monitoredMin: number) =>
  monitoredMin > 0 ? Math.max(0, Math.min(100, Math.round((100 * (b.light + 2 * b.loud + 3 * b.very_loud)) / monitoredMin))) : 0;

/** Words for the breathing level the member sees (never a diagnosis). */
export const breathingWord = (interruptions: number, monitoredMin: number) => {
  if (monitoredMin < 60) return null;
  const perHour = interruptions / (monitoredMin / 60);
  return perHour < 5 ? 'Steady' : perHour < 15 ? 'Some interruptions' : 'Many interruptions';
};

/** Words for a loudness level, for the report. */
export const loudnessWord = (db: number | null) => (db === null ? '—' : db < 10 ? 'Light' : db < 20 ? 'Loud' : 'Very loud');
