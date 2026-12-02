// ============================================================================
// npm run check:hrv
// ============================================================================
// Checks the HRV maths (src/shell/hrv.ts) on made-up fingertip signals whose
// true answer is known, because the beats were put in by this script.
//
// What it can show: the maths finds the beats, gets the HRV and heart rate
// right, takes camera noise off, and refuses to give a number when the signal
// is too poor. What it can't show: how a real fingertip on a real phone camera
// behaves. That needs a phone and a chest strap.
//
// Plain JavaScript on purpose, so it runs with Node alone (22.6 or newer):
// Node reads hrv.ts itself.
// ============================================================================

import { hrvFromCamera, hrvFromIntervals, hrvRecorder } from '../src/shell/hrv.ts';

// ---- A made-up fingertip signal ---------------------------------------------------

/** Random numbers that come out the same every run. */
const random = (seed) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const bell = (r) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());

/**
 * One recording.
 *   bpm, swingMs, scatterMs   the heart: its rate, how far breathing swings the
 *                             gap between beats, and beat-to-beat scatter
 *   size, noise               how big the pulse is in the picture, and the
 *                             camera's frame-to-frame noise (same units)
 *   fps, dropRate             frames a second, and the share of frames lost
 *   bumps                     moments (ms) the finger moved
 *   redWashedOut              the light is too bright for red
 *   takenIn                   the unit of the camera's own clock: 's', 'ns' or 'none'
 */
const record = (o) => {
  const r = random(o.seed);
  const seconds = o.seconds ?? 60.4;
  const fps = o.fps ?? 30;
  const size = o.size ?? 1.5;
  const noise = o.noise ?? 0.03;
  const gap = 60000 / o.bpm;

  const beats = [];
  for (let t = -2000 + r() * 500; t < seconds * 1000 + 2000;) {
    beats.push(t);
    t += gap + o.swingMs * Math.sin((2 * Math.PI * 0.25 * t) / 1000 + 1) + o.scatterMs * bell(r);
  }
  // One pulse: a fast rise, a slow fall, and a smaller second wave.
  const pulse = (ms, rr) => {
    const x = ms / 1000;
    const a = 0.055 + 0.02 * (rr / 1000);
    return ((x / a) ** 2 * Math.exp(-x / a)) / 0.5413 + 0.3 * Math.exp(-(((x - 0.36 * (rr / 1000) - 0.12) / 0.07) ** 2));
  };
  const blood = (ms) => {
    let v = 0;
    for (let i = 0; i < beats.length; i++) {
      const d = ms - beats[i];
      if (d < 0) break;
      if (d <= 3000) v += pulse(d, (beats[i + 1] ?? beats[i] + gap) - beats[i]);
    }
    return v;
  };

  const frames = [];
  const frame = 1000 / fps;
  for (let k = 0; k * frame < seconds * 1000; k++) {
    if (o.dropRate && r() < o.dropRate) continue;
    const ms = k * frame + 0.3 * bell(r);
    // Breathing changes the size of the pulse and moves the whole signal up and down.
    const p = blood(ms) * size * (1 + 0.15 * Math.sin((2 * Math.PI * 0.25 * ms) / 1000));
    let drift = 0.5 * size * Math.sin((2 * Math.PI * 0.25 * ms) / 1000) + 0.75 * size * Math.sin((2 * Math.PI * 0.05 * ms) / 1000 + 2);
    for (const at of o.bumps ?? []) drift += 6 * size * Math.exp(-(((ms - at) / 400) ** 2));
    const takenMs = 500000 + ms;
    frames.push({
      // The app gets each frame a few ms late, and never the same amount late.
      at: Math.round(1700000000000 + ms + Math.max(0, 6 + 5 * bell(r))),
      taken: o.takenIn === 'none' ? 0 : o.takenIn === 'ns' ? takenMs * 1e6 : takenMs / 1000,
      red: o.redWashedOut ? 255 : 200 - (o.noPulse ? 0 : p) + drift + noise * bell(r),
      green: 40 - 0.5 * (o.noPulse ? 0 : p) + 0.3 * drift + 0.7 * noise * bell(r),
    });
  }
  // The true answer, over the stretch the maths uses (it leaves 2.5 s off the
  // start and 0.5 s off the end).
  const inside = beats.filter((b) => b >= 2500 && b <= seconds * 1000 - 500);
  const rr = inside.slice(1).map((b, i) => b - inside[i]);
  let squares = 0;
  for (let i = 1; i < rr.length; i++) squares += (rr[i] - rr[i - 1]) ** 2;
  return { frames, hrv: Math.sqrt(squares / (rr.length - 1)), hr: 60000 / (rr.reduce((a, b) => a + b, 0) / rr.length) };
};

// ---- The checks ---------------------------------------------------------------------

let failed = 0;
let count = 0;
const check = (name, ok, detail = '') => {
  count++;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

/**
 * Close enough: within 5 ms, or within 15% for a large HRV. A large HRV reads
 * a few per cent low here, because the made-up pulse changes shape with the
 * length of the beat, as a real one does, and the timing point moves with it.
 */
const close = (got, truth) => Math.abs(got - truth) <= Math.max(5, 0.15 * truth);

const HEARTS = {
  'a slow heart with a very high HRV': { bpm: 42, swingMs: 90, scatterMs: 40 },
  'a runner’s heart with a high HRV': { bpm: 48, swingMs: 70, scatterMs: 30 },
  'an everyday heart': { bpm: 60, swingMs: 25, scatterMs: 12 },
  'a faster heart with a low HRV': { bpm: 75, swingMs: 8, scatterMs: 5 },
  'a fast heart with a very low HRV': { bpm: 95, swingMs: 3, scatterMs: 3 },
};
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Runs one kind of recording eight times. Every reading given must be close. */
const run = (o) => {
  let readings = 0;
  let worst = 0;
  let wrong = 0;
  const problems = {};
  let truth = 0;
  let last = null;
  for (const seed of SEEDS) {
    const rec = record({ ...o, seed });
    const res = hrvFromCamera(rec.frames);
    truth += rec.hrv / SEEDS.length;
    last = res;
    if (!res.ok) { problems[res.why] = (problems[res.why] ?? 0) + 1; continue; }
    readings++;
    worst = Math.max(worst, Math.abs(res.reading.rmssd - rec.hrv));
    if (!close(res.reading.rmssd, rec.hrv) || Math.abs(res.reading.restingHr - rec.hr) > 1) wrong++;
  }
  const said = Object.entries(problems).map(([why, n]) => `${n} ${why}`).join(', ');
  return { readings, wrong, problems, last, detail: `true HRV about ${truth.toFixed(0)} ms; ${readings} of ${SEEDS.length} gave a reading, furthest off ${worst.toFixed(1)} ms${said ? `; ${said}` : ''}` };
};

// 1. The sums, on gaps worked out by hand.
{
  const alternating = Array.from({ length: 60 }, (_, i) => (i % 2 ? 850 : 800));
  const a = hrvFromIntervals(alternating);
  check('gaps of 800 and 850 ms in turn give an HRV of 50.0 and 73 beats a minute', a?.rmssd === 50 && a?.restingHr === 73, `${a?.rmssd}, ${a?.restingHr}`);
  const missed = [...alternating];
  missed[20] = 1650; // one missed beat
  const m = hrvFromIntervals(missed);
  check('a missed beat is thrown out, not counted', m?.rmssd === 50 && m?.gaps === 59, `${m?.rmssd}, ${m?.gaps} gaps kept`);
  check('too few gaps give no number', hrvFromIntervals(alternating.slice(0, 20)) === null);
  const ragged = alternating.map((v, i) => (i % 5 === 0 ? 1650 : v));
  check('too many bad gaps give no number', hrvFromIntervals(ragged) === null);
}

// 2. A good signal, for every kind of heart. An HRV near 5 ms is at the edge
//    of what can be told from none at all (under 3 ms is refused), so there it
//    is enough that most recordings give a reading and none gives a wrong one.
for (const [name, heart] of Object.entries(HEARTS)) {
  const r = run({ ...heart });
  const enough = name === 'a fast heart with a very low HRV' ? SEEDS.length / 2 : SEEDS.length;
  check(`a good signal: ${name}`, r.readings >= enough && r.wrong === 0, r.detail);
}

// 3. The camera's own clock, in either unit, and without it.
{
  const heart = HEARTS['an everyday heart'];
  const s = run({ ...heart, takenIn: 's' });
  check('camera clock in seconds (iPhone) is used', s.readings === SEEDS.length && s.wrong === 0 && s.last.clock === 'camera', s.detail);
  const ns = run({ ...heart, takenIn: 'ns' });
  check('camera clock in billionths of a second (Android) is used', ns.readings === SEEDS.length && ns.wrong === 0 && ns.last.clock === 'camera', ns.detail);
  const none = run({ ...heart, takenIn: 'none' });
  check('with no camera clock, arrival times still give a reading', none.readings === SEEDS.length && none.wrong === 0 && none.last.clock === 'arrival', none.detail);
}

// 4. What a phone does to the frames.
{
  const heart = HEARTS['an everyday heart'];
  const fast = run({ ...heart, fps: 60 });
  check('60 frames a second', fast.readings === SEEDS.length && fast.wrong === 0 && fast.last.fps === 60, fast.detail);
  const lost = run({ ...heart, dropRate: 0.01 });
  check('1 frame in 100 lost', lost.readings === SEEDS.length && lost.wrong === 0, lost.detail);
  const green = run({ ...heart, redWashedOut: true });
  check('red washed out by the light: green carries the pulse', green.readings === SEEDS.length && green.wrong === 0 && green.last.ok && green.last.reading.channel === 'green', green.detail);
}

// 5. A finger that moves.
{
  const heart = HEARTS['an everyday heart'];
  const once = run({ ...heart, bumps: [30000] });
  check('one movement: those beats are thrown out and the reading stands', once.readings === SEEDS.length && once.wrong === 0, once.detail);
  // In between, it may give a reading or not, but never a wrong one.
  for (const bumps of [[20000, 41000], [12000, 30000, 47000], [9000, 22000, 36000, 50000], [8000, 18000, 28000, 38000, 48000]]) {
    for (const [name, h] of [['an everyday heart', heart], ['a faster heart with a low HRV', HEARTS['a faster heart with a low HRV']]]) {
      const some = run({ ...h, bumps });
      check(`${bumps.length} movements: ${name}: no wrong number`, some.wrong === 0, some.detail);
    }
  }
  const often = run({ ...heart, bumps: [9000, 17000, 25000, 33000, 41000, 49000, 55000] });
  check('seven movements: no number, and it says the signal wasn’t steady', often.readings === 0 && often.problems.unsteady === SEEDS.length, often.detail);
}

// 6. Camera noise. It reads as HRV that isn't there, most of all for a low HRV,
//    so every reading given must still be close, and a faint signal is refused.
for (const name of ['a faster heart with a low HRV', 'a fast heart with a very low HRV', 'an everyday heart', 'a runner’s heart with a high HRV']) {
  for (const noise of [0.015, 0.03, 0.06, 0.1, 0.15, 0.25, 0.4]) {
    const r = run({ ...HEARTS[name], noise });
    check(`noise ${noise} of a pulse of 1.5: ${name}: no wrong number`, r.wrong === 0, r.detail);
  }
}
{
  const faint = run({ ...HEARTS['a faster heart with a low HRV'], size: 0.4 });
  check('a faint pulse and a low HRV: no number, and it says the signal was too faint', faint.readings === 0 && faint.problems.faint === SEEDS.length, faint.detail);
  const strong = run({ ...HEARTS['a runner’s heart with a high HRV'], size: 0.4 });
  check('a faint pulse but a high HRV: the noise is small next to it, so a reading', strong.readings === SEEDS.length && strong.wrong === 0, strong.detail);
}

// 7. The noise allowance itself: how much HRV the noise really added, against
//    how much the maths reckoned it added.
{
  let added = 0;
  let reckoned = 0;
  for (const seed of SEEDS) {
    const heart = HEARTS['a faster heart with a low HRV'];
    const quiet = hrvFromCamera(record({ ...heart, seed, noise: 0.000001 }).frames);
    const noisy = hrvFromCamera(record({ ...heart, seed, noise: 0.06 }).frames);
    if (!quiet.ok || !noisy.ok) continue;
    added += noisy.reading.rawRmssd ** 2 - quiet.reading.rawRmssd ** 2;
    reckoned += noisy.reading.noiseMs ** 2;
  }
  const ratio = Math.sqrt(Math.max(0, added) / reckoned);
  check('the noise taken off matches the noise that was added (within a quarter)', ratio > 0.75 && ratio < 1.25, `added ÷ reckoned = ${ratio.toFixed(2)}`);
}

// 8. Nothing to measure.
{
  const none = run({ ...HEARTS['an everyday heart'], noPulse: true });
  check('no finger on the lens: no number', none.readings === 0, none.detail);
  const brief = run({ ...HEARTS['an everyday heart'], seconds: 30 });
  check('half a minute is too short: no number', brief.readings === 0 && brief.problems.short === SEEDS.length, brief.detail);
}

// 9. Collecting the minute, as the screen does it: the camera is on before the
//    fingertip is, and the fingertip can come off.
{
  const heart = HEARTS['an everyday heart'];
  const second = (ms, covered) => ({ frame: { at: 1700000000000 + ms, taken: ms / 1000, red: covered ? 200 : 20, green: 40 }, covered });
  const feed = (script) => {
    const minute = hrvRecorder();
    let again = 0;
    let fullAt = -1;
    let seconds = 0;
    for (let ms = 0; ms < 200000 && fullAt < 0; ms += 33) {
      const now = minute.add(second(ms, script(ms)).frame, script(ms));
      if (now.startedAgain) again++;
      if (now.full) fullAt = ms;
      seconds = now.seconds;
    }
    return { again, fullAt, seconds, frames: minute.frames() };
  };
  const steady = feed((ms) => ms >= 3000);
  check('the minute starts when the fingertip covers the lens, not when the camera starts', steady.fullAt >= 63000 && steady.fullAt < 63100 && steady.again === 0, `full at ${(steady.fullAt / 1000).toFixed(1)} s`);
  const slip = feed((ms) => ms >= 3000 && !(ms >= 20000 && ms < 20600));
  check('a slip of under a second doesn’t start the minute again', slip.again === 0 && slip.fullAt < 63100, `full at ${(slip.fullAt / 1000).toFixed(1)} s`);
  const lifted = feed((ms) => ms >= 3000 && !(ms >= 20000 && ms < 24000));
  check('a fingertip off for four seconds starts the minute again, once', lifted.again === 1 && lifted.fullAt >= 84000 && lifted.fullAt < 84100, `started again ${lifted.again} time, full at ${(lifted.fullAt / 1000).toFixed(1)} s`);
  check('after starting again, only the new minute is kept', lifted.frames[0].at === 1700000000000 + 24024 && Math.abs(lifted.seconds - 60) < 0.05, `${lifted.frames.length} frames, ${lifted.seconds.toFixed(2)} s`);
  const never = feed(() => false);
  check('with no fingertip, nothing is collected', never.fullAt < 0 && never.frames.length === 0);

  // The whole path: a made-up recording through the collector, then the sums.
  const rec = record({ ...heart, seed: 3, seconds: 70 });
  const minute = hrvRecorder();
  let used = 0;
  for (const f of rec.frames) { used++; if (minute.add(f, true).full) break; }
  const res = hrvFromCamera(minute.frames());
  check('a collected minute gives a reading', res.ok && used < rec.frames.length && res.reading.seconds === 57, res.ok ? `HRV ${res.reading.rmssd} ms, ${res.reading.restingHr} bpm, ${res.reading.seconds} s used` : res.why);
}

console.log(`\n${count - failed} of ${count} checks passed.`);
if (failed) process.exit(1);
