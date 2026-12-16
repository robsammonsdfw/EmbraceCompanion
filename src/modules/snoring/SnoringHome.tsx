// ============================================================================
// Snoring Tracker — start tonight, and this phone's past nights.
//   https://go.embracehealth.ai/snoring   opens here (ZQuiet's box QR, the main app)
// Not a medical test: it estimates snoring sounds and never looks for apnea.
// ============================================================================

import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AudioManager } from 'react-native-audio-api';

import { MAIN_APP_URL } from '@/shell/config';
import { PermissionCard } from '@/shell/PermissionCard';
import { font, themed, useTheme } from '@/shell/theme';
import { Body, Button, Card, GradientCard, Label, ListRow, Screen, Segmented, Title } from '@/shell/ui';
import * as Linking from 'expo-linking';

import { pruneClips, useNights } from './nights';
import { clearError, startNight } from './session';
import { usePlan, useSeen, useSession } from './useSnoring';

export const DISCLAIMER = 'This estimates snoring sounds. It doesn’t detect sleep apnea and isn’t a medical test.';

const useStyles = themed((t) => StyleSheet.create({
  heroLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1.6, color: 'rgba(255,255,255,0.85)', textTransform: 'uppercase' },
  heroTitle: { fontFamily: font.headline, fontSize: 38, lineHeight: 40, color: '#FFFFFF', textTransform: 'uppercase' },
  heroNote: { fontSize: 14, color: 'rgba(255,255,255,0.92)' },
  tip: { flexDirection: 'row', gap: 8 },
  tipDot: { color: t.accent, fontSize: 15, lineHeight: 22 },
}));

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

export function SnoringHome() {
  const s = useStyles();
  const t = useTheme();
  const session = useSession();
  const nights = useNights();
  const [plan, update] = usePlan();
  const [understood, markUnderstood] = useSeen('disclaimer');
  const [zquietSeen, markZquietSeen] = useSeen('zquiet');
  const [micOk, setMicOk] = useState<boolean | null>(null);

  // Clips older than seven days go when the tracker opens.
  useEffect(() => { pruneClips(); }, []);
  useEffect(() => { void AudioManager.checkRecordingPermissions().then((p) => setMicOk(p === 'Granted')).catch(() => setMicOk(false)); }, []);
  // A night already recording: go straight to it.
  useEffect(() => { if (session.phase === 'recording') router.replace('/snoring/live'); }, [session.phase]);

  const begin = async () => {
    await startNight(plan);
    router.replace('/snoring/live');
  };

  return (
    <Screen>
      <GradientCard style={{ minHeight: 150, justifyContent: 'flex-end' }}>
        <Text style={s.heroLabel}>Snoring Tracker</Text>
        <Text style={s.heroTitle}>Tonight</Text>
        <Text style={s.heroNote}>Leave your phone by the bed. In the morning you’ll see how much you snored, when, and how loud.</Text>
      </GradientCard>

      {!understood && (
        <Card tone="teal">
          <Title>Before you start</Title>
          <Body>{DISCLAIMER}</Body>
          <Body muted>If someone has seen you stop breathing in your sleep, you wake up gasping, or you’re very sleepy in the day, talk to a doctor. Those can be signs of sleep apnea, which a phone can’t detect.</Body>
          <Button title="I understand" onPress={markUnderstood} />
        </Card>
      )}

      {understood && micOk === false && <PermissionCard kind="snoring" onReady={() => setMicOk(true)} />}

      {session.phase === 'error' && (
        <Card tone="danger"><Body>{session.message}</Body><Button kind="secondary" title="OK" onPress={clearError} /></Card>
      )}

      {understood && micOk && (
        <Card>
          <Label>Wearing ZQuiet tonight?</Label>
          <Segmented
            options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'skip', label: 'Not using it' }]}
            value={plan.woreZquiet === true ? 'yes' : plan.woreZquiet === false ? 'no' : 'skip'}
            onChange={(v) => update({ woreZquiet: v === 'yes' ? true : v === 'no' ? false : null })}
          />
          {plan.woreZquiet === true && !zquietSeen && (
            <View style={{ gap: 8 }}>
              <Body muted>Use ZQuiet as its instructions say, and follow the warnings that come with it. It’s for adults. If you’ve been told you have sleep apnea, or you have loose teeth, dentures or gum problems, ask your doctor or dentist first.</Body>
              <Button kind="secondary" title="Got it" onPress={markZquietSeen} />
            </View>
          )}
          <Body muted>Some nights with it and some without, and you’ll see the difference.</Body>

          <Label>Start listening</Label>
          <Segmented options={[{ value: '0', label: 'Now' }, { value: '15', label: 'In 15 min' }, { value: '30', label: 'In 30 min' }]}
            value={String(plan.delayMin)} onChange={(v) => update({ delayMin: Number(v) })} />

          <Label>Stop on its own</Label>
          <Segmented options={[{ value: '0', label: 'When I stop it' }, { value: '7', label: '7 h' }, { value: '8', label: '8 h' }, { value: '9', label: '9 h' }]}
            value={String(plan.stopAfterHours ?? 0)} onChange={(v) => update({ stopAfterHours: v === '0' ? null : Number(v) })} />

          <Label>Keep the loudest clips</Label>
          <Segmented options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]}
            value={plan.clips ? 'on' : 'off'} onChange={(v) => update({ clips: v === 'on' })} />
          <Body muted>{plan.clips
            ? 'Up to five 10-second clips, kept on this phone only for 7 days. Nothing is uploaded. To keep one longer, save it to iCloud Drive or Files from the report.'
            : 'Off: nothing you say or hear is kept. Only the numbers are saved.'}</Body>

          <View style={{ gap: 6 }}>
            {['Plug your phone in.', 'Put it within about an arm’s length of your head, screen down.', 'Turn on Do Not Disturb if calls would wake you; a call pauses the recording.'].map((tip) => (
              <View key={tip} style={s.tip}><Text style={s.tipDot}>•</Text><Body style={{ flex: 1 }}>{tip}</Body></View>
            ))}
          </View>
          <Button title="Start tonight" icon="moon" onPress={begin} />
        </Card>
      )}

      {nights.length > 0 && (
        <Card style={{ paddingVertical: 4 }}>
          {nights.slice(0, 14).map((n, i) => (
            <ListRow key={n.clientNightId} icon="moon-outline" tint={t.indigo}
              title={fmtDate(n.report.endedAt)}
              sub={`${n.report.snorePct}% snoring · ${n.report.eventCount} snores${n.woreZquiet === true ? ' · ZQuiet' : ''}`}
              onPress={() => router.push({ pathname: '/snoring/report', params: { id: n.clientNightId } })}
              last={i === Math.min(nights.length, 14) - 1} />
          ))}
        </Card>
      )}

      <Card style={{ paddingVertical: 4 }}>
        <ListRow icon="stats-chart-outline" title="Trends and ZQuiet comparison" sub="Every night, with and without ZQuiet, in EmbraceHealthAI"
          onPress={() => Linking.openURL(`${MAIN_APP_URL}?view=sleep.snoring`)} last />
      </Card>
      <Body muted style={{ textAlign: 'center', fontSize: 12 }}>{DISCLAIMER}</Body>
    </Screen>
  );
}
