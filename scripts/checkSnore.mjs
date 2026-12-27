// ============================================================================
// npm run check:snore
// ============================================================================
// Runs the snoring detector (src/modules/snoring/detector.ts) on made-up nights
// whose true answer is known, because this script put the snores in.
//
// What it can show: snores that keep breathing time are found and counted;
// speech-like and steady sounds aren't counted as snoring; quiet stays quiet;
// a gap in the recording is a gap, not quiet. What it can't show: a real
// bedroom on a real phone. That needs real nights.
//
// Plain JavaScript, run by Node alone (22.6 or newer reads the .ts file).
// ============================================================================

import { SnoreDetector, confirmSnores, snoreIndex, breathingWord, isStirring } from '../src/modules/snoring/detector.ts';

const SR = 16000;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('ok  ', m); } else { fail++; console.log('FAIL', m); } };

const random = (seed) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** A night of `sec` seconds: room noise plus whatever `add(t, i)` puts in. */
const night = (sec, add, seed = 1) => {
  const r = random(seed);
  const out = new Float32Array(sec * SR);
  for (let i = 0; i < out.length; i++) out[i] = (r() - 0.5) * 0.004 + add(i / SR, i);
  return out;
};

/** A snore: a 0.9 s burst of a low buzz (110 Hz with harmonics), rising and falling. */
const snore = (t, at, amp = 0.08) => {
  const x = t - at;
  if (x < 0 || x > 0.9) return 0;
  const env = Math.sin((Math.PI * x) / 0.9);
  return amp * env * (Math.sin(2 * Math.PI * 110 * x) + 0.6 * Math.sin(2 * Math.PI * 220 * x) + 0.3 * Math.sin(2 * Math.PI * 330 * x));
};
/** Speech-like: 1.5 s bursts of higher, wandering tones at irregular times. */
const speech = (t, at) => {
  const x = t - at;
  if (x < 0 || x > 1.5) return 0;
  const f = 900 + 600 * Math.sin(2 * Math.PI * 3 * x);
  return 0.05 * Math.sin(2 * Math.PI * f * x) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 5 * x)) + 0.02 * Math.sin(2 * Math.PI * 2400 * x);
};

const run = (samples, startMs = Date.UTC(2026, 11, 15, 6, 0, 0)) => {
  const d = new SnoreDetector(SR, startMs);
  const chunk = 1600; // 100 ms, like the recorder's buffers
  for (let i = 0; i < samples.length; i += chunk) d.push(samples.subarray(i, i + chunk), startMs + ((i + chunk) / SR) * 1000);
  return { d, report: d.finish(startMs + (samples.length / SR) * 1000) };
};

// 1. Ten minutes: four minutes quiet, then three minutes of snoring every 4 s, then three quiet.
{
  const times = []; for (let t = 240; t < 420; t += 4) times.push(t);
  const { report } = run(night(600, (t) => times.reduce((s, at) => s + snore(t, at), 0)));
  ok(report.monitoredMin === 10, `monitored 10 min (got ${report.monitoredMin})`);
  ok(Math.abs(report.eventCount - times.length) <= 2, `found ${report.eventCount} of ${times.length} snores`);
  ok(report.snoreMin >= 2.7 && report.snoreMin <= 3.2, `snoring time about 3 min (got ${report.snoreMin})`);
  ok(report.periodCount === 1, `one snoring period (got ${report.periodCount})`);
  ok(report.avgIntensityDb > 6, `loudness above the room (got ${report.avgIntensityDb} dB)`);
  ok(report.gapMin === 0, 'no gap');
  ok(report.hourly.length === 1 && report.hourly[0].events === report.eventCount, 'hourly row adds up');
}

// 2. Talking at irregular times: not snoring.
{
  const r = random(7); const times = []; let t = 20; while (t < 580) { times.push(t); t += 2 + r() * 25; }
  const { report, d } = run(night(600, (tt) => times.reduce((s, at) => s + speech(tt, at), 0), 3));
  ok(report.eventCount === 0, `speech: no snores (got ${report.eventCount})`);
  ok(d.sounds.length > 5 && report.noiseMin > 0, `speech heard as other noise (${report.noiseMin} min)`);
}

// 3. Snore-like sounds without breathing rhythm (three random thumps): not snoring.
{
  const times = [60, 200, 410];
  const { report } = run(night(600, (t) => times.reduce((s, at) => s + snore(t, at), 0), 5));
  ok(report.eventCount === 0, `isolated low sounds aren't snoring (got ${report.eventCount})`);
}

// 4. Silence.
{
  const { report } = run(night(300, () => 0, 9));
  ok(report.eventCount === 0 && report.snorePct === 0 && report.avgIntensityDb === null, 'quiet night: nothing');
}

// 5. A five-minute gap in the middle (the recording stopped): counted as a gap, not as quiet.
{
  const startMs = Date.UTC(2026, 11, 15, 6, 0, 0);
  const a = night(300, () => 0, 11), b = night(300, () => 0, 12);
  const d = new SnoreDetector(SR, startMs);
  for (let i = 0; i < a.length; i += 1600) d.push(a.subarray(i, i + 1600), startMs + ((i + 1600) / SR) * 1000);
  const resume = startMs + 600_000; // 5 min of nothing, then 5 more min of audio
  for (let i = 0; i < b.length; i += 1600) d.push(b.subarray(i, i + 1600), resume + ((i + 1600) / SR) * 1000);
  const report = d.finish(resume + 300_000);
  ok(report.monitoredMin === 10 && report.gapMin === 5, `gap: 10 heard, 5 missing (got ${report.monitoredMin} / ${report.gapMin})`);
}

// 6. Louder snores land in a louder band.
{
  const times = []; for (let t = 30; t < 270; t += 4) times.push(t);
  const soft = run(night(300, (t) => times.reduce((s, at) => s + snore(t, at, 0.012), 0), 21)).report;
  const loud = run(night(300, (t) => times.reduce((s, at) => s + snore(t, at, 0.2), 0), 21)).report;
  ok(soft.eventCount > 0 && loud.eventCount > 0, 'soft and loud snoring both found');
  ok(loud.avgIntensityDb > soft.avgIntensityDb + 10, `louder is louder (${soft.avgIntensityDb} → ${loud.avgIntensityDb} dB)`);
  ok(loud.intensityBands.very_loud > 0 || loud.intensityBands.loud > 0, 'loud snoring in a loud band');
}

// 7. The rhythm rule on its own.
{
  const s = (start, like = true) => ({ start, end: start + 1, meanDb: 10, peakDb: 12, lowRatio: 0.8, centroid: 300, snoreLike: like });
  ok(confirmSnores([s(0), s(4), s(8)]).every(Boolean), 'three, 4 s apart: snoring');
  ok(!confirmSnores([s(0), s(4)]).some(Boolean), 'only two: not yet');
  ok(!confirmSnores([s(0), s(20), s(40)]).some(Boolean), '20 s apart: not breathing rhythm');
  ok(confirmSnores([s(0), s(4), s(5, false), s(8)]).filter(Boolean).length === 3, 'a non-snore sound in between is ignored');
}

// 8. acoustic-2: the minute-by-minute timeline, the breathing rate and the Snore Index.
{
  const times = []; for (let t = 240; t < 420; t += 4) times.push(t);
  const { report } = run(night(600, (t) => times.reduce((s, at) => s + snore(t, at), 0)));
  const b = report.timeline.band;
  ok(b.length === 10, `timeline has 10 minutes (got ${b.length})`);
  ok(b.slice(0, 4).every((x) => x === 0) && b.slice(4, 7).every((x) => x >= 1 && x <= 3) && b.slice(8).every((x) => x === 0), `quiet, snoring, quiet minutes (got ${b.join(',')})`);
  ok(report.breathing.rateBrpm !== null && Math.abs(report.breathing.rateBrpm - 15) <= 1, `breathing rate about 15 a minute (got ${report.breathing.rateBrpm})`);
  ok(report.breathing.interruptions === 0, `steady snoring: no interruptions (got ${report.breathing.interruptions})`);
  ok(report.periods.length === 1 && report.periods[0].start >= 239 && report.periods[0].start <= 241, 'one period for the player, at 4 min');
  ok(snoreIndex({ light: 60, loud: 30, very_loud: 10 }, 480) === 31 && snoreIndex({ light: 1, loud: 0, very_loud: 0 }, 0) === 0, 'Snore Index matches the server');
  ok(breathingWord(0, 480) === 'Steady' && breathingWord(60, 480) === 'Some interruptions' && breathingWord(200, 480) === 'Many interruptions' && breathingWord(3, 30) === null, 'breathing words');
  const ser = report.breathing.series;
  ok(ser && ser.rate.length === 1 && ser.rate[0] !== null && Math.abs(ser.rate[0] - 15) <= 1, `acoustic-3: rate per 10 minutes about 15 (got ${ser?.rate})`);
  ok(ser && ser.flow.length === 10 && ser.flow.every((x) => x === 0), `acoustic-3: steady snoring is normal breathing every minute (got ${ser?.flow})`);
  ok(ser && ser.disturb.length === 1 && ser.disturb[0] === 0, 'acoustic-3: no disturbances in the hour');
}

// 9. Snoring with silences of 20 s ended by a louder snore: counted as interruptions.
{
  const times = [], loud = new Set();
  let t = 30;
  for (let k = 0; k < 6; k++) {
    for (let j = 0; j < 6; j++) { times.push(t); t += 4; }
    t += 20;                 // the silence
    loud.add(t); times.push(t); t += 4;
  }
  const { report } = run(night(Math.ceil(t + 30), (x) => times.reduce((s, at) => s + snore(x, at, loud.has(at) ? 0.3 : 0.06), 0)));
  ok(report.breathing.interruptions >= 5 && report.breathing.interruptions <= 6, `interruptions found (got ${report.breathing.interruptions} of 6)`);
  ok(report.breathing.steadyPct !== null && report.breathing.steadyPct < 100, `steady share below 100% (got ${report.breathing.steadyPct})`);
  const ser = report.breathing.series;
  ok(ser && ser.disturb.reduce((a, b) => a + b, 0) === report.breathing.interruptions, `acoustic-3: disturbances per hour add up to the interruptions (got ${ser?.disturb})`);
  ok(ser && ser.flow.filter((x) => x === 2).length >= 5, `acoustic-3: minutes with an interruption marked low (got ${ser?.flow})`);
}

// 9b. Smart wake-up: steady snoring isn't stirring; irregular sounds or a long one are.
{
  const snd = (start, len = 1) => ({ start, end: start + len, meanDb: 10, peakDb: 14, lowRatio: 0.7, centroid: 400 });
  const steady = []; for (let t = 0; t < 120; t += 4) steady.push(snd(t, 1.2));
  ok(!isStirring(steady, 120), 'steady snoring: not stirring');
  ok(!isStirring([], 120) && !isStirring([snd(100, 0.5)], 120), 'quiet, or one small sound: not stirring');
  ok(isStirring([snd(70, 0.8), snd(71.5, 1.2), snd(90, 0.6), snd(113, 1)], 120), 'irregular rustling: stirring');
  ok(isStirring([snd(100, 7)], 120), 'one long sound (talking, sitting up): stirring');
  ok(!isStirring([snd(10, 7)], 120), 'a long sound over a minute ago: not stirring now');
}

// 10. A gap in the recording shows as "not heard" minutes in the timeline.
{
  const startMs = Date.UTC(2026, 11, 15, 6, 0, 0);
  const d = new SnoreDetector(SR, startMs);
  const a = night(120, () => 0);
  for (let i = 0; i < a.length; i += 1600) d.push(a.subarray(i, i + 1600), startMs + ((i + 1600) / SR) * 1000);
  const b2 = night(120, () => 0, 7);
  const off = 420_000; // resumes at 7 min
  for (let i = 0; i < b2.length; i += 1600) d.push(b2.subarray(i, i + 1600), startMs + off + ((i + 1600) / SR) * 1000);
  const r = d.finish(startMs + off + 120_000);
  const tl = r.timeline.band;
  ok(tl[0] === 0 && tl[3] === -1 && tl[4] === -1 && tl[8] === 0, `gap minutes are "not heard" (got ${tl.join(',')})`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
