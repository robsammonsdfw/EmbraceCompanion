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

import { SnoreDetector, confirmSnores } from '../src/modules/snoring/detector.ts';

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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
