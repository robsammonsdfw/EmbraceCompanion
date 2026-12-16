// ============================================================================
// Bedtime sounds and the wake-up alarm (react-native-audio-api, already in the
// 1.2.0 build: no new build needed).
// ============================================================================
// The sound plays only during "time to sleep" (the start delay). Listening
// begins when it stops, so it's never counted as snoring.
//
// The alarm rings at the wake-up time the member set. The recorder is still
// running then, which is what keeps the app awake with the phone locked, so
// the alarm can play. It rises gently and rings until the member stops it, or
// for 10 minutes.
//
// Noise is made here (no sound files): white is flat, pink falls 3 dB an
// octave (Paul Kellet's filter), brown falls 6 dB (a leaky sum). A short
// buffer loops; 30 seconds is long enough that the loop isn't heard.
// ============================================================================

import { AudioContext, type AudioBufferSourceNode, type GainNode, type OscillatorNode } from 'react-native-audio-api';

export type SoundKey = 'none' | 'pink' | 'brown' | 'white' | 'rain' | 'ocean';
export const SOUNDS: { key: SoundKey; label: string }[] = [
  { key: 'none', label: 'No sound' },
  { key: 'pink', label: 'Pink noise' },
  { key: 'brown', label: 'Brown noise' },
  { key: 'white', label: 'White noise' },
  { key: 'rain', label: 'Soft rain' },
  { key: 'ocean', label: 'Ocean waves' },
];

const RATE = 22_050;
const LOOP_SEC = 30;

/** Pure: one loop of the sound, mono, -1..1. */
export const noise = (key: Exclude<SoundKey, 'none'>, sec = LOOP_SEC, rate = RATE, seed = 7): Float32Array<ArrayBuffer> => {
  let s = seed >>> 0;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  const out = new Float32Array(new ArrayBuffer(Math.round(sec * rate) * 4));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, brown = 0;
  for (let i = 0; i < out.length; i++) {
    const w = rnd();
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    brown = (brown + 0.02 * w) / 1.02;
    const t = i / rate;
    switch (key) {
      case 'white': out[i] = w * 0.25; break;
      case 'pink': out[i] = pink * 0.9; break;
      case 'brown': out[i] = brown * 3.2; break;
      case 'rain': out[i] = pink * 0.6 + (rnd() > 0.9993 ? rnd() * 0.5 : 0); break;
      // Waves: brown noise swelling every ~10 s (3 swells per loop, so the loop joins smoothly).
      case 'ocean': out[i] = brown * 3.2 * (0.35 + 0.65 * Math.pow(Math.sin((Math.PI * t * 3) / sec), 2)); break;
    }
  }
  // Fade the loop's ends into each other.
  const fade = Math.round(rate * 0.5);
  for (let i = 0; i < fade; i++) { const g = i / fade; out[i] *= g; out[out.length - 1 - i] *= g; }
  return out;
};

let ctx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;
let gain: GainNode | null = null;
let alarmOsc: OscillatorNode[] = [];
let alarmTimer: ReturnType<typeof setInterval> | null = null;

const context = () => { if (!ctx) ctx = new AudioContext({ sampleRate: RATE }); return ctx; };

/** Plays a bedtime sound for `minutes`, fading out over its last minute. */
export const playBedtime = (key: SoundKey, minutes: number, volume = 0.6) => {
  stopBedtime();
  if (key === 'none' || minutes <= 0) return;
  const c = context();
  const data = noise(key);
  const buf = c.createBuffer(1, data.length, RATE);
  buf.copyToChannel(data, 0);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const g = c.createGain();
  const now = c.currentTime, end = now + minutes * 60;
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(volume, now + 3);
  g.gain.setValueAtTime(volume, Math.max(now + 3, end - 60));
  g.gain.linearRampToValueAtTime(0, end);
  src.connect(g); g.connect(c.destination);
  src.start(now); src.stop(end + 0.5);
  source = src; gain = g;
};

export const stopBedtime = () => {
  try { source?.stop(); } catch { /* already stopped */ }
  try { source?.disconnect(); gain?.disconnect(); } catch { /* gone */ }
  source = null; gain = null;
};

/** A soft three-note chime, repeating, rising in volume over 60 s. Stops itself after 10 minutes. */
export const startAlarm = () => {
  stopAlarm();
  const c = context();
  const g = c.createGain();
  g.connect(c.destination);
  const t0 = c.currentTime;
  g.gain.setValueAtTime(0.05, t0);
  g.gain.linearRampToValueAtTime(0.7, t0 + 60);
  const notes = [523.25, 659.25, 783.99];
  let n = 0;
  const ring = () => {
    const now = c.currentTime;
    notes.forEach((f, i) => {
      const o = c.createOscillator();
      const env = c.createGain();
      o.frequency.setValueAtTime(f, now);
      env.gain.setValueAtTime(0, now + i * 0.35);
      env.gain.linearRampToValueAtTime(1, now + i * 0.35 + 0.03);
      env.gain.linearRampToValueAtTime(0, now + i * 0.35 + 1.1);
      o.connect(env); env.connect(g);
      o.start(now + i * 0.35); o.stop(now + i * 0.35 + 1.2);
      alarmOsc.push(o);
    });
    alarmOsc = alarmOsc.slice(-12);
    n += 1;
    if (n > 200) stopAlarm();
  };
  ring();
  alarmTimer = setInterval(ring, 3000);
};

export const stopAlarm = () => {
  if (alarmTimer) clearInterval(alarmTimer);
  alarmTimer = null;
  for (const o of alarmOsc) { try { o.stop(); } catch { /* done */ } }
  alarmOsc = [];
};

/** The next time the clock shows hh:mm, from `from` (ms). */
export const nextAt = (hhmm: string, from: number) => {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(from); d.setHours(h, m, 0, 0);
  if (d.getTime() <= from + 60_000) d.setDate(d.getDate() + 1);
  return d.getTime();
};
