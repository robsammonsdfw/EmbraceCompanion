// ============================================================================
// Recording a night (react-native-audio-api), with the phone locked.
// ============================================================================
// The microphone runs all night; every buffer goes straight into the detector
// (detector.ts) and is then thrown away. The only audio ever kept is the
// optional loudest clips, on this phone (clips.ts), never sent anywhere.
//
//   iPhone:  the audio background mode keeps the app running while it records.
//   Android: a "Snoring Tracker is listening" notification runs it as a
//            microphone foreground service (the audio library's own service).
//
// A start delay doesn't stop the microphone: it listens but ignores what it
// hears until the delay is up, because a phone may suspend an app that isn't
// recording. A phone call or another app taking the microphone ends up as a
// gap in the report, never as quiet.
// ============================================================================

import { Platform } from 'react-native';
import { AudioManager, AudioRecorder, RecordingNotificationManager } from 'react-native-audio-api';

import { ensureAndroidNotifications } from '@/shell/permissions';
import { restoreAudio } from '@/shell/speech';

import { ClipKeeper } from './clips';
import { nextAt, playBedtime, startAlarm, stopAlarm, stopBedtime, type SoundKey } from './sounds';
import { isStirring, SnoreDetector, type NightReport } from './detector';
import { saveFinishedNight, type LocalNight } from './nights';

export const SMART_WINDOW_MIN = 30;
const STIR_CHECK_MS = 5_000;
const SAMPLE_RATE = 16_000;
const BUFFER = 1_600; // 100 ms

export type NightPlan = {
  /** Time to sleep: listening starts after this, and the bedtime sound plays until then. */
  delayMin: number;
  /** Stop on its own after this many hours; null = until Stop is pressed (or the alarm). */
  stopAfterHours: number | null;
  /** Keep recordings of each snore on this phone (on by default). */
  clips: boolean;
  sound: SoundKey;
  /** Wake-up time "07:30", or null for no alarm. */
  alarm: string | null;
  /** Smart wake-up: ring at the first stirring in the SMART_WINDOW_MIN before the alarm (never later than it). */
  smartWake: boolean;
  /** Daily bedtime reminder "22:30" (a notification made on this phone), or null. */
  bedtimeReminder: string | null;
  /** Tonight's factors and remedies (options.ts keys). */
  factors: string[];
  remedies: string[];
};

export type SessionState =
  | { phase: 'idle' }
  | { phase: 'recording'; startedAt: number; listeningFrom: number; stopAt: number | null; alarmAt: number | null; interrupted: boolean; clips: number; plan: NightPlan }
  | { phase: 'saving' }
  | { phase: 'alarm'; nightId: string | null }
  | { phase: 'error'; message: string };

let state: SessionState = { phase: 'idle' };
let version = 0;
const listeners = new Set<() => void>();
const set = (s: SessionState) => { state = s; version += 1; listeners.forEach((l) => l()); };
export const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const getVersion = () => version;
/** The state at one change count (see useSession in useSnoring.ts for why the count is passed in). */
export const stateAt = (_version: number): SessionState => state;
export const currentState = () => state;

let recorder: AudioRecorder | null = null;
let detector: SnoreDetector | null = null;
let clips: ClipKeeper | null = null;
let clientNightId = '';
let interruptSub: { remove: () => void } | null = null;
let stopping = false;
let lastStirCheck = 0;

const newId = () => `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const open = async (r: AudioRecorder) => {
  AudioManager.setSystemOptions({
    // measurement: no automatic gain, so loudness compares night to night.
    // defaultToSpeaker: the bedtime sound and the alarm come out of the speaker, not the earpiece.
    ios: { category: 'playAndRecord', mode: 'measurement', options: ['mixWithOthers', 'allowBluetoothA2DP', 'defaultToSpeaker'] },
  });
  await AudioManager.setAudioSessionActivity(true);
  const started = await r.start();
  if (started.status === 'error') throw new Error(started.message);
};

/** Starts tonight's recording. Ask for the microphone first (PermissionCard kind "snoring"). */
export const startNight = async (plan: NightPlan) => {
  if (state.phase === 'recording') return;
  if ((await AudioManager.checkRecordingPermissions()) !== 'Granted') {
    set({ phase: 'error', message: 'The Companion isn’t allowed to use the microphone. You can allow it in Settings.' });
    return;
  }
  await ensureAndroidNotifications().catch(() => undefined);
  const startedAt = Date.now();
  const listeningFrom = startedAt + Math.max(0, plan.delayMin) * 60_000;
  clientNightId = newId();
  detector = null;
  clips = plan.clips ? new ClipKeeper(clientNightId) : null;
  const r = new AudioRecorder();
  recorder = r;
  stopping = false;

  const ready = r.onAudioReady({ sampleRate: SAMPLE_RATE, bufferLength: BUFFER, channelCount: 1 }, (e) => {
    const now = Date.now();
    if (now < listeningFrom || stopping) return;
    const samples = new Float32Array(e.buffer.getChannelData(0));
    if (!detector) {
      // The night begins once the delay is over, at the rate the phone actually gives.
      detector = new SnoreDetector(e.buffer.sampleRate || SAMPLE_RATE, now - (samples.length / (e.buffer.sampleRate || SAMPLE_RATE)) * 1000);
      if (clips) { const k = clips; detector.onSound = (s) => k.consider(s); }
    }
    detector.push(samples, now);
    clips?.feed(samples, detector.sampleRate);
    const st = state;
    if (st.phase === 'recording') {
      if (clips && clips.count !== st.clips) set({ ...st, clips: clips.count });
      if (st.alarmAt !== null && now >= st.alarmAt) void ringAlarm();
      else if (st.alarmAt !== null && st.plan.smartWake && now >= st.alarmAt - SMART_WINDOW_MIN * 60_000 && now - lastStirCheck >= STIR_CHECK_MS) {
        // Inside the window: wake at the first stirring (lighter sleep), not in the middle of deep sleep.
        lastStirCheck = now;
        if (isStirring(detector.sounds, detector.nowSec)) void ringAlarm();
      }
      else if (st.stopAt !== null && now >= st.stopAt) void stopNight();
    }
  });
  if (ready.status === 'error') { set({ phase: 'error', message: ready.message }); return; }

  try {
    if (Platform.OS === 'android') {
      await RecordingNotificationManager.show({ title: 'Snoring Tracker', contentText: 'Listening for snoring. Sound stays on your phone.' }).catch(() => undefined);
    }
    AudioManager.observeAudioInterruptions(true);
    interruptSub?.remove();
    interruptSub = AudioManager.addSystemEventListener('interruption', (ev) => {
      const st = state;
      if (st.phase !== 'recording') return;
      if (ev.type === 'began') set({ ...st, interrupted: true });
      // When the call or the other app lets go, pick the microphone back up. The time in between is a gap.
      if (ev.type === 'ended' && recorder) void open(recorder).then(() => set({ ...st, interrupted: false })).catch(() => undefined);
    });
    await open(r);
    if (plan.sound !== 'none' && plan.delayMin > 0) playBedtime(plan.sound, plan.delayMin);
    set({ phase: 'recording', startedAt, listeningFrom, stopAt: plan.stopAfterHours ? listeningFrom + plan.stopAfterHours * 3600_000 : null,
      alarmAt: plan.alarm ? nextAt(plan.alarm, listeningFrom) : null, interrupted: false, clips: 0, plan });
  } catch (e) {
    await teardown();
    set({ phase: 'error', message: `The microphone isn’t available right now. ${(e as Error).message || ''}`.trim() });
  }
};

const teardown = async () => {
  stopBedtime(); stopAlarm();
  if (alarmTimeout) clearTimeout(alarmTimeout);
  alarmTimeout = null;
  interruptSub?.remove(); interruptSub = null;
  if (recorder) { recorder.clearOnAudioReady(); await recorder.stop().catch(() => undefined); }
  recorder = null;
  if (Platform.OS === 'android') await RecordingNotificationManager.hide().catch(() => undefined);
  AudioManager.observeAudioInterruptions(false);
  await restoreAudio().catch(() => undefined);
};

/** Works out the report and saves it (on the phone, and sends it when it can). Null when nothing was listened to. */
const finishAndSave = async (plan: NightPlan, ended: number): Promise<string | null> => {
  let report: NightReport;
  if (detector) report = detector.finish(ended);
  else return null; // stopped before the delay was over
  const kept = clips ? await clips.finish().catch(() => []) : [];
  const night: LocalNight = saveFinishedNight({
    clientNightId, report, factors: plan.factors, remedies: plan.remedies, clips: kept,
    platform: Platform.OS === 'ios' ? 'ios' : 'android', utcOffsetMin: -new Date().getTimezoneOffset(),
  });
  detector = null; clips = null;
  return night.clientNightId;
};

/** Stops, works out the report and saves it. Returns the night's id. */
export const stopNight = async (): Promise<string | null> => {
  const st = state;
  if (st.phase !== 'recording' || stopping) return null;
  stopping = true;
  set({ phase: 'saving' });
  const ended = Date.now();
  await teardown();
  const id = await finishAndSave(st.plan, ended);
  set({ phase: 'idle' });
  return id;
};

let alarmTimeout: ReturnType<typeof setTimeout> | null = null;
let alarmNight: string | null = null;

/**
 * Wake-up time: the night is saved, then the alarm rings. The microphone stays
 * open (ignored) until the member stops the alarm: that's what keeps the app
 * running with the phone locked, so the alarm can be heard.
 */
const ringAlarm = async () => {
  const st = state;
  if (st.phase !== 'recording' || stopping) return;
  stopping = true;
  alarmNight = await finishAndSave(st.plan, Date.now());
  startAlarm();
  set({ phase: 'alarm', nightId: alarmNight });
  alarmTimeout = setTimeout(() => { void dismissAlarm(); }, 10 * 60_000);
};

/** Stops the alarm. Returns the night it ended. */
export const dismissAlarm = async (): Promise<string | null> => {
  const id = alarmNight;
  alarmNight = null;
  await teardown();
  set({ phase: 'idle' });
  return id;
};

export const clearError = () => { if (state.phase === 'error') set({ phase: 'idle' }); };
