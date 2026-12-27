// ============================================================================
// The night in progress. The phone can be locked: recording carries on.
// ============================================================================

import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, AppState, StyleSheet, Text, View } from 'react-native';

import { font, themed, useTheme } from '@/shell/theme';
import { Body, Button, Card, Ionicons, Screen } from '@/shell/ui';

import { dismissAlarm, stopNight } from './session';
import { SOUNDS } from './sounds';
import { useSession } from './useSnoring';

const useStyles = themed((t) => StyleSheet.create({
  center: { alignItems: 'center', gap: 10, paddingVertical: 28 },
  label: { fontSize: 13, fontWeight: '800', letterSpacing: 1.4, color: t.dim, textTransform: 'uppercase' },
  clock: { fontFamily: font.display, fontSize: 88, lineHeight: 92, color: t.text, fontVariant: ['tabular-nums'] },
  sub: { fontSize: 15, color: t.dim, textAlign: 'center' },
}));

const hms = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}`;
};

/** The clock, read into state each 15 s and when the app comes back (React's compiler: never read the clock while drawing). */
const useNow = () => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') setNow(Date.now()); });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  return now;
};

export function SnoringLive() {
  const s = useStyles();
  const t = useTheme();
  const session = useSession();
  const now = useNow();
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (session.phase === 'idle' && !busy) router.replace('/snoring'); }, [session.phase, busy]);

  const stop = () => Alert.alert('Stop for tonight?', 'You’ll see your report straight away.', [
    { text: 'Keep listening', style: 'cancel' },
    { text: 'Stop', style: 'destructive', onPress: async () => {
      setBusy(true);
      const id = await stopNight();
      setBusy(false);
      router.replace(id ? { pathname: '/snoring/report', params: { id } } : '/snoring');
    } },
  ]);

  if (session.phase === 'alarm') {
    return (
      <Screen>
        <View style={s.center}>
          <Ionicons name="sunny" size={48} color={t.amber} />
          <Text style={[s.clock, { fontSize: 54, lineHeight: 58 }]}>Good morning</Text>
          <Text style={s.sub}>Your night is saved.</Text>
        </View>
        <Button title="Stop the alarm and see my night" icon="alarm-outline" onPress={async () => {
          const id = await dismissAlarm();
          router.replace(id ? { pathname: '/snoring/report', params: { id } } : '/snoring');
        }} />
      </Screen>
    );
  }
  if (session.phase === 'saving') {
    return <Screen><View style={s.center}><Text style={s.label}>Working out your report…</Text></View></Screen>;
  }
  if (session.phase !== 'recording') return <Screen><View /></Screen>;

  const waiting = now < session.listeningFrom;
  const minsLeft = Math.ceil((session.listeningFrom - now) / 60_000);
  return (
    <Screen>
      <View style={s.center}>
        <Ionicons name="moon" size={40} color={t.indigo} />
        <Text style={s.label}>{waiting ? 'Starts listening in' : 'Listening'}</Text>
        <Text style={s.clock}>{waiting ? `${minsLeft} min` : hms(Math.max(0, (now - session.listeningFrom) / 1000))}</Text>
        <Text style={s.sub}>{session.stopAt ? `Stops on its own at ${new Date(session.stopAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.` : 'Tap Stop when you get up.'}</Text>
        {waiting && session.plan.sound !== 'none' && <Text style={s.sub}>Playing {SOUNDS.find((x) => x.key === session.plan.sound)?.label.toLowerCase()}. It fades out when listening starts.</Text>}
        {session.alarmAt && (
          <Text style={s.sub}>{session.plan.smartWake
            ? `Wake between ${new Date(session.alarmAt - 30 * 60_000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} and ${new Date(session.alarmAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
            : `Alarm at ${new Date(session.alarmAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`}</Text>
        )}
        {session.plan.remedies.includes('zquiet') && <Text style={s.sub}>Wearing ZQuiet tonight</Text>}
        {session.plan.clips && <Text style={s.sub}>{session.clips} recording{session.clips === 1 ? '' : 's'} kept on this phone</Text>}
      </View>
      {session.interrupted && (
        <Card tone="orange"><Body>Another app or a call is using the microphone. Listening picks up again when it’s done; the time in between shows as a gap.</Body></Card>
      )}
      <Card>
        <Body muted>You can lock your phone now. Keep it plugged in, screen down, near your head.</Body>
      </Card>
      <Button title="Stop and see my report" kind="secondary" icon="stop-circle-outline" onPress={stop} busy={busy} />
    </Screen>
  );
}
