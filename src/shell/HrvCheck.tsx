// ============================================================================
// HRV check: one minute with a fingertip over the back camera and its light
// (COMPANION_HRV_CHECK.md, in EmbraceMacro docs/).
//
//   https://go.embracehealth.ai/hrv?return_to=…   opens this screen
//   return_to   the web page Done goes back to (one of our three web apps)
//
// For a member with no watch: it measures HRV and resting heart rate and saves
// both to the main app, where they show in the HRV and Resting HR widgets, the
// Health Metrics tiles and Rest & Recovery.
//
// How it runs:
//   1. The minute starts when the fingertip covers the lens, and starts again
//      if the fingertip comes off for more than a second: HRV needs one
//      unbroken minute.
//   2. Each frame's colour and the camera's own time for it are kept in memory
//      (PulseCamera.tsx). No picture is kept.
//   3. At the end, src/shell/hrv.ts finds every beat and works out the two
//      numbers, or says why it can't. Nothing is saved unless it is sure.
//   4. The numbers go to POST /health/reading on the main API, source
//      'companion'. A second check on the same day replaces the first.
//
// NOT YET CHECKED ON A PHONE (Dec 1, 2026). Test builds show a line of working
// figures under the result, for comparing with a chest strap.
// ============================================================================

import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { lensCovered } from '@/modules/run/calc/pulse';

import { HttpError, mainApi } from './api';
import { TEST_BUILD } from './build';
import { hrvFromCamera, hrvRecorder, HRV_SECONDS, type HrvProblem, type HrvReading, type HrvResult } from './hrv';
import { finish as openLink, safeReturnTo } from './links';
import { PermissionCard } from './PermissionCard';
import { hasCamera } from './permissions';
import { PulseCamera, type PulseSample } from './PulseCamera';
import { font, themed, useTheme } from './theme';
import { Body, Button, Card, Hero, Label, Screen } from './ui';

/** No frame at all by now means the camera isn't running. */
const NO_PICTURE_MS = 8000;
/** Give up after this long without one unbroken minute. */
const GIVE_UP_MS = 4 * 60 * 1000;
const AWAKE = 'hrv-check';

type Phase = 'intro' | 'ask' | 'measuring' | 'working' | 'done' | 'again';
type Signal = 'none' | 'dark' | 'good';
type Saving = 'saving' | 'saved' | 'failed';

const WHY: Record<HrvProblem, string> = {
  short: 'That stopped before a full minute was collected, so nothing was saved. Keep your fingertip on the camera until the countdown ends.',
  'no-pulse': 'No steady pulse came through, so nothing was saved. Cover the camera and its light completely with your fingertip, press gently, and hold still.',
  unsteady: 'That wasn’t steady enough, so nothing was saved. Rest your hand on something, keep your fingertip still with the same gentle pressure, and try again.',
  faint: 'Your pulse came through too faintly to time, so nothing was saved. Warm your hand, press a little more gently, cover the light as well as the camera, and try again.',
};

const SIGNAL: Record<Signal, string> = {
  good: 'Good signal. Hold still.',
  dark: 'Too dark. Cover the light too.',
  none: 'Cover the camera with your fingertip.',
};

/** The phone's time zone by name ("America/Denver"), for the main app to find the member's day. */
const phoneZone = (): string | undefined => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
};

const useStyles = themed((t) => StyleSheet.create({
  step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  stepNumber: { fontFamily: font.display, fontSize: 22, lineHeight: 24, color: t.accent, width: 18 },
  stepText: { flex: 1, fontSize: 15, lineHeight: 22, color: t.text },
  camera: { height: 110, borderRadius: 20 },
  count: { fontFamily: font.display, fontSize: 120, lineHeight: 124, color: t.text, textAlign: 'center', fontVariant: ['tabular-nums'] },
  countLabel: { textAlign: 'center' },
  signal: { fontSize: 17, fontWeight: '800', textAlign: 'center' },
  numbers: { flexDirection: 'row', gap: 12 },
  number: { flex: 1, gap: 2 },
  value: { fontFamily: font.display, fontSize: 68, lineHeight: 70, color: t.text, fontVariant: ['tabular-nums'] },
  small: { fontSize: 13, lineHeight: 19 },
  test: { fontSize: 12, lineHeight: 17, color: t.faint, fontVariant: ['tabular-nums'] },
}));

export function HrvCheck() {
  const s = useStyles();
  const t = useTheme();
  const params = useLocalSearchParams<{ return_to?: string }>();
  const returnTo = safeReturnTo(params.return_to);

  const [phase, setPhase] = useState<Phase>('intro');
  const [remaining, setRemaining] = useState(HRV_SECONDS);
  const [signal, setSignal] = useState<Signal>('none');
  const [startedAgain, setStartedAgain] = useState(false);
  const [result, setResult] = useState<HrvResult | null>(null);
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState<Saving>('saving');
  const [saveProblem, setSaveProblem] = useState('');

  // The recording. Kept out of React's state: 30 frames a second would redraw
  // the screen 30 times a second.
  const live = useRef(false);
  const minute = useRef(hrvRecorder());
  const startedAt = useRef(0);
  const lastFrameAt = useRef(0);
  const lastShown = useRef(0);

  const save = useCallback(async (reading: HrvReading) => {
    setSaving('saving');
    setSaveProblem('');
    const tz = phoneZone();
    try {
      // No date is sent: the main app takes today in the member's own zone.
      await mainApi('/health/reading', { method: 'POST', body: { metric: 'hrv', value: reading.rmssd, source: 'companion', tz } });
      await mainApi('/health/reading', { method: 'POST', body: { metric: 'restingHeartRate', value: reading.restingHr, source: 'companion', tz } });
      setSaving('saved');
    } catch (e) {
      // 404: the main API is older than this route (added Dec 1, 2026).
      setSaveProblem(
        !(e instanceof HttpError) ? 'Check your connection.'
          : e.status === 401 ? 'Sign in again, then save.'
          : e.status === 404 ? 'EmbraceHealthAI can’t take this reading yet.'
          : e.message,
      );
      setSaving('failed');
    }
  }, []);

  const stop = useCallback((why: string) => {
    live.current = false;
    minute.current = hrvRecorder();
    setProblem(why);
    setPhase('again');
  }, []);

  const workOut = useCallback(() => {
    live.current = false;
    setPhase('working');
    // A moment for "Working it out" to show before the sums hold the screen.
    setTimeout(() => {
      const res = hrvFromCamera(minute.current.frames());
      minute.current = hrvRecorder();
      setResult(res);
      if (res.ok) {
        setPhase('done');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        void save(res.reading);
      } else {
        setProblem(WHY[res.why]);
        setPhase('again');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      }
    }, 80);
  }, [save]);

  const begin = () => {
    minute.current = hrvRecorder();
    startedAt.current = Date.now();
    lastFrameAt.current = 0;
    lastShown.current = 0;
    live.current = true;
    setRemaining(HRV_SECONDS);
    setSignal('none');
    setStartedAgain(false);
    setResult(null);
    setProblem('');
    setPhase('measuring');
  };

  const start = () => {
    if (hasCamera()) begin();
    else setPhase('ask');
  };

  const onSample = useCallback((sm: PulseSample) => {
    if (!live.current) return;
    lastFrameAt.current = sm.t;
    const covered = lensCovered(sm.red, sm.green, sm.blue);
    const now = minute.current.add({ at: sm.t, taken: sm.taken, red: sm.red, green: sm.green }, covered);
    // The fingertip came off: the minute has to be unbroken, so it started again.
    if (now.startedAgain) setStartedAgain(true);
    if (sm.t - lastShown.current > 400 || now.startedAgain) {
      lastShown.current = sm.t;
      setSignal(sm.red < 40 ? 'dark' : covered ? 'good' : 'none');
      setRemaining(Math.max(0, Math.ceil(HRV_SECONDS - now.seconds)));
    }
    if (now.full) workOut();
  }, [workOut]);

  // The clock ends the check when the camera sends nothing, or a steady minute never comes.
  useEffect(() => {
    if (phase !== 'measuring') return undefined;
    const timer = setInterval(() => {
      if (!live.current) return;
      const waited = Date.now() - startedAt.current;
      if (!lastFrameAt.current && waited > NO_PICTURE_MS) stop('The camera sent no picture. Close the Companion, open it again and try once more.');
      else if (waited > GIVE_UP_MS) stop('A steady minute didn’t come together, so nothing was saved. Rest your hand on something and keep your fingertip over the camera and its light until the countdown ends.');
    }, 1000);
    return () => clearInterval(timer);
  }, [phase, stop]);

  // The screen stays on for the minute.
  useEffect(() => {
    if (phase !== 'measuring') return undefined;
    void activateKeepAwakeAsync(AWAKE).catch(() => undefined);
    return () => { void deactivateKeepAwake(AWAKE).catch(() => undefined); };
  }, [phase]);

  // Leaving the screen ends the recording.
  useEffect(() => () => { live.current = false; minute.current = hrvRecorder(); }, []);

  const done = () => {
    if (returnTo) { void openLink(returnTo); return; }
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const reading = result?.ok ? result.reading : null;

  return (
    <Screen>
      <Hero>HRV check</Hero>

      {phase === 'intro' && (
        <>
          <Body muted>One minute with your phone’s camera measures your heart rate variability (HRV) and resting heart rate, for your readiness in EmbraceHealthAI.</Body>
          <Card>
            <View style={s.step}><Text style={s.stepNumber}>1</Text><Text style={s.stepText}>Do it just after waking if you can. Sit or lie still, and rest the hand holding your phone on something.</Text></View>
            <View style={s.step}><Text style={s.stepNumber}>2</Text><Text style={s.stepText}>Cover the back camera and its light with a fingertip. Press gently: too hard squeezes the pulse out.</Text></View>
            <View style={s.step}><Text style={s.stepNumber}>3</Text><Text style={s.stepText}>Hold still and breathe normally for {HRV_SECONDS} seconds. Your phone buzzes when it’s done.</Text></View>
          </Card>
          <Button title="Start" icon="pulse" onPress={start} />
          <Body muted style={s.small}>The light gets warm. For fitness use only. Not a medical device.</Body>
        </>
      )}

      {phase === 'ask' && <PermissionCard kind="hrv" onReady={begin} />}

      {phase === 'measuring' && (
        <>
          <PulseCamera active torch onSample={onSample} onError={stop} style={s.camera} />
          <Card>
            <Text style={s.count}>{remaining}</Text>
            <Label style={s.countLabel}>seconds to go</Label>
            <Text style={[s.signal, { color: signal === 'good' ? t.green : t.amber }]}>{SIGNAL[signal]}</Text>
            {startedAgain && <Body muted style={{ ...s.small, textAlign: 'center' }}>Your fingertip came off the camera, so the minute started again.</Body>}
          </Card>
          <Button kind="secondary" title="Cancel" onPress={() => { live.current = false; minute.current = hrvRecorder(); setPhase('intro'); }} />
        </>
      )}

      {phase === 'working' && <Card><Body>Working it out…</Body></Card>}

      {phase === 'done' && reading && (
        <>
          <Card>
            <View style={s.numbers}>
              <View style={s.number}>
                <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>{reading.rmssd.toFixed(1)}</Text>
                <Label>HRV · ms</Label>
              </View>
              <View style={s.number}>
                <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>{reading.restingHr}</Text>
                <Label>Resting HR · bpm</Label>
              </View>
            </View>
            {saving === 'saving' && <Body muted>Saving…</Body>}
            {saving === 'saved' && <Body style={{ color: t.green }}>Saved to EmbraceHealthAI. It shows in your HRV and Resting HR widgets and in Rest &amp; Recovery.</Body>}
            {saving === 'failed' && <Body style={{ color: t.red }}>Not saved yet. {saveProblem}</Body>}
          </Card>
          {saving === 'failed' && <Button title="Save again" icon="cloud-upload-outline" onPress={() => { void save(reading); }} />}
          <Body muted style={s.small}>
            A one-minute check usually reads lower than a watch’s overnight HRV, and moves more from day to day. Measure the same way each time so your numbers compare. A fitness estimate, not a medical measurement.
          </Body>
          <Button title="Done" onPress={done} kind={saving === 'failed' ? 'secondary' : 'primary'} />
          <Button kind="ghost" title="Measure again" onPress={begin} />
        </>
      )}

      {phase === 'again' && (
        <>
          <Card tone="orange"><Body>{problem}</Body></Card>
          <Button title="Try again" icon="refresh" onPress={start} />
          <Button kind="ghost" title="Close" onPress={done} />
        </>
      )}

      {/* Never shown in the App Store or Google Play build. */}
      {TEST_BUILD && result && (
        <Text style={s.test}>
          {`Test figures: ${result.clock} clock · ${result.fps} frames a second · ${result.ok ? 'reading' : result.why}\n`}
          {result.ok
            ? `${result.reading.beats} beats · ${result.reading.gaps} gaps kept · ${(result.reading.dropped * 100).toFixed(0)}% thrown out · alike ${result.reading.alike.toFixed(3)} · ${result.reading.channel}\nRMSSD ${result.reading.rawRmssd} before noise, ${result.reading.noiseMs} ms of noise taken off, ${result.reading.seconds} s used`
            : `${result.beats} beats · ${result.gaps} gaps kept · ${(result.dropped * 100).toFixed(0)}% thrown out · alike ${result.alike.toFixed(3)} · noise ${Number.isFinite(result.noiseMs) ? result.noiseMs.toFixed(1) : '∞'} ms`}
        </Text>
      )}
    </Screen>
  );
}
