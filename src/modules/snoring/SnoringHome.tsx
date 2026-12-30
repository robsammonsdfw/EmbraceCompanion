// ============================================================================
// Snoring Tracker — Record, Results, Trends, Learn, Settings (bottom tabs).
//   https://go.embracehealth.ai/snoring   opens here (ZQuiet's box QR, the main app)
// Amit's SnoreLab-style screens (docs/SNORING_TRACKER_V2.md in EmbraceMacro).
// Not a medical test: it estimates snoring sounds and never names a condition.
// ============================================================================

import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AudioManager } from 'react-native-audio-api';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAIN_APP_URL } from '@/shell/config';
import { cancelDailyReminder, setDailyReminder } from '@/shell/push';
import { PermissionCard } from '@/shell/PermissionCard';
import { font, radius, themed, useTheme } from '@/shell/theme';
import { Body, Button, Card, GradientCard, Ionicons, Label, ListRow, Segmented, Title, type IconName } from '@/shell/ui';

import { KEEP_DAYS, MAX_CLIPS } from './clips';
import { LearnTab, TipOfTheDay } from './Learn';
import { CheckIn, DISCLAIMER, NightView } from './NightView';
import { bringInAccountNights, deleteLocalNight, pruneClips, useNights } from './nights';
import { labelFor, useCustomOptions } from './options';
import { summarize, TabBar, type Tab } from './parts';
import { clearError, SMART_WINDOW_MIN, startNight } from './session';
import { SOUNDS } from './sounds';
import { TrendsTab } from './TrendsTab';
import { usePlan, useSeen, useSession } from './useSnoring';

export { DISCLAIMER };

const useStyles = themed((t) => StyleSheet.create({
  page: { flex: 1, backgroundColor: t.bg },
  pad: { padding: 16, gap: 14, paddingBottom: 32 },
  heroLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1.6, color: 'rgba(255,255,255,0.85)', textTransform: 'uppercase' },
  heroTitle: { fontFamily: font.headline, fontSize: 38, lineHeight: 40, color: '#FFFFFF', textTransform: 'uppercase' },
  heroNote: { fontSize: 14, color: 'rgba(255,255,255,0.92)' },
  alarm: { position: 'absolute', right: 16, top: 16, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill },
  alarmText: { color: '#FFFFFF', fontFamily: font.display, fontSize: 20 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { width: '48%', flexGrow: 1, backgroundColor: t.card, borderRadius: radius.tile, padding: 16, gap: 6, alignItems: 'center', minHeight: 128, justifyContent: 'center', ...t.raised },
  tileTitle: { fontFamily: font.title, fontSize: 14, letterSpacing: 1, color: t.text, textTransform: 'uppercase', textAlign: 'center' },
  tileSub: { fontSize: 13, color: t.dim, textAlign: 'center' },
  tip: { flexDirection: 'row', gap: 8 },
  tipDot: { color: t.accent, fontSize: 15, lineHeight: 22 },
}));

const ALARMS = ['off', '05:30', '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00'];
const BEDTIMES = ['off', '21:30', '22:00', '22:30', '23:00', '23:30', '00:00'];
const clockLabel = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(); d.setHours(h, m, 0, 0); return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };

function Tile({ icon, title, sub, onPress }: { icon: IconName; title: string; sub: string; onPress: () => void }) {
  const s = useStyles();
  const t = useTheme();
  return (
    <Pressable style={({ pressed }) => [s.tile, pressed && { opacity: 0.75 }]} accessibilityRole="button" accessibilityLabel={`${title}: ${sub}`} onPress={onPress}>
      <Ionicons name={icon} size={34} color={t.accent} />
      <Text style={s.tileTitle}>{title}</Text>
      <Text style={s.tileSub} numberOfLines={2}>{sub}</Text>
    </Pressable>
  );
}

function RecordTab({ onTab }: { onTab: (t: Tab) => void }) {
  const s = useStyles();
  const session = useSession();
  const nights = useNights();
  const [plan, update] = usePlan();
  const { saved } = useCustomOptions();
  const [understood, markUnderstood] = useSeen('disclaimer');
  const [zquietSeen, markZquietSeen] = useSeen('zquiet');
  const [micOk, setMicOk] = useState<boolean | null>(null);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [alarmOpen, setAlarmOpen] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => { void AudioManager.checkRecordingPermissions().then((p) => setMicOk(p === 'Granted')).catch(() => setMicOk(false)); }, []);

  const thisMonth = nights.filter((n) => { const d = new Date(n.report.endedAt), m = new Date(now); return d.getMonth() === m.getMonth() && d.getFullYear() === m.getFullYear(); }).length;
  const sound = SOUNDS.find((x) => x.key === plan.sound)?.label ?? 'No sound';
  const begin = async () => { await startNight(plan); router.replace('/snoring/live'); };

  return (
    <>
      <GradientCard style={{ minHeight: 170, justifyContent: 'flex-end' }}>
        <Pressable style={s.alarm} accessibilityRole="button" accessibilityLabel="Wake-up alarm" onPress={() => setAlarmOpen((x) => !x)}>
          <Ionicons name="alarm-outline" size={20} color="#FFFFFF" />
          <Text style={s.alarmText}>{plan.alarm ? clockLabel(plan.alarm) : 'Off'}</Text>
        </Pressable>
        <Ionicons name="moon" size={36} color="#FFFFFF" />
        <Text style={s.heroLabel}>Snoring Tracker</Text>
        <Text style={s.heroTitle}>Tonight</Text>
        <Text style={s.heroNote}>Leave your phone by the bed. In the morning you’ll see how much you snored, when, and how loud.</Text>
      </GradientCard>

      {alarmOpen && (
        <Card>
          <Label>Wake-up alarm</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {ALARMS.map((a) => {
              const on = (plan.alarm ?? 'off') === a;
              return <Button key={a} kind={on ? 'primary' : 'secondary'} title={a === 'off' ? 'Off' : clockLabel(a)} style={{ minWidth: 90 }} onPress={() => { update({ alarm: a === 'off' ? null : a }); setAlarmOpen(false); }} />;
            })}
          </View>
          <Label>Smart wake-up</Label>
          <Segmented options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} value={plan.smartWake ? 'on' : 'off'} onChange={(v) => update({ smartWake: v === 'on' })} />
          <Body muted>{plan.smartWake
            ? `In the ${SMART_WINDOW_MIN} minutes before your alarm, it rings as soon as it hears you stir (turning over, moving), when sleep is lighter and waking is easier. Never later than your alarm time.`
            : 'A gentle chime at that time stops the recording.'} Keep your phone’s volume up and leave the Companion running.</Body>
        </Card>
      )}

      {!understood && (
        <Card tone="teal">
          <Title>Before you start</Title>
          <Body>{DISCLAIMER}</Body>
          <Body muted>If someone has seen you stop breathing in your sleep, you wake up gasping, or you’re very sleepy in the day, talk to a doctor. A phone can’t tell what causes them.</Body>
          <Button title="I understand" onPress={markUnderstood} />
        </Card>
      )}
      {understood && micOk === false && <PermissionCard kind="snoring" onReady={() => setMicOk(true)} />}
      {session.phase === 'error' && <Card tone="danger"><Body>{session.message}</Body><Button kind="secondary" title="OK" onPress={clearError} /></Card>}

      <View style={s.tiles}>
        <Tile icon="bed-outline" title="Time to sleep" sub={plan.delayMin ? `${plan.delayMin} min · ${sound}` : 'Listen right away'} onPress={() => setSleepOpen((x) => !x)} />
        <Tile icon="play-circle-outline" title="Results" sub={`${thisMonth} this month`} onPress={() => onTab('results')} />
        <Tile icon="medkit-outline" title="Remedies" sub={summarize(plan.remedies.map((k) => labelFor(saved, 'remedy', k)))} onPress={() => router.push({ pathname: '/snoring/pick', params: { kind: 'remedy', night: 'tonight' } })} />
        <Tile icon="list-outline" title="Factors" sub={summarize(plan.factors.map((k) => labelFor(saved, 'factor', k)))} onPress={() => router.push({ pathname: '/snoring/pick', params: { kind: 'factor', night: 'tonight' } })} />
      </View>

      {sleepOpen && (
        <Card>
          <Label>Start listening</Label>
          <Segmented options={[{ value: '0', label: 'Now' }, { value: '15', label: '15 min' }, { value: '30', label: '30 min' }, { value: '45', label: '45 min' }]}
            value={String(plan.delayMin)} onChange={(v) => update({ delayMin: Number(v) })} />
          <Label>Sound while you fall asleep</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {SOUNDS.map((x) => <Button key={x.key} kind={plan.sound === x.key ? 'primary' : 'secondary'} title={x.label} style={{ minWidth: 120 }} onPress={() => update({ sound: x.key })} />)}
          </View>
          <Body muted>{plan.delayMin === 0 ? 'Choose a time to sleep to play a sound.' : 'The sound fades out and listening starts when the time is up, so it never counts as snoring.'}</Body>
        </Card>
      )}

      {plan.remedies.includes('zquiet') && !zquietSeen && (
        <Card tone="teal">
          <Body>Use ZQuiet as its instructions say, and follow the warnings that come with it. It’s for adults. If you’ve been told you have sleep apnea, or you have loose teeth, dentures or gum problems, ask your doctor or dentist first.</Body>
          <Button kind="secondary" title="Got it" onPress={markZquietSeen} />
        </Card>
      )}

      <TipOfTheDay />

      {understood && micOk && (
        <>
          <View style={{ gap: 6 }}>
            {['Plug your phone in.', 'Put it within about an arm’s length of your head, screen down.', 'Turn on Do Not Disturb if calls would wake you; a call pauses the recording.'].map((tip) => (
              <View key={tip} style={s.tip}><Text style={s.tipDot}>•</Text><Body style={{ flex: 1 }}>{tip}</Body></View>
            ))}
          </View>
          <Button title="Start" icon="moon" onPress={begin} />
        </>
      )}
      <Body muted style={{ textAlign: 'center', fontSize: 12 }}>{DISCLAIMER}</Body>
    </>
  );
}

function ResultsTab({ onTab }: { onTab: (t: Tab) => void }) {
  const nights = useNights();
  const [id, setId] = useState<string | null>(null);
  const i = Math.max(0, nights.findIndex((n) => n.clientNightId === id));
  const night = nights[i];
  if (!night) {
    return (
      <Card>
        <Title>No nights yet</Title>
        <Body muted>Start tonight’s recording and your first report shows here in the morning.</Body>
        <Button title="Go to Record" onPress={() => onTab('record')} />
      </Card>
    );
  }
  return (
    <NightView night={night}
      onPrev={i < nights.length - 1 ? () => setId(nights[i + 1].clientNightId) : undefined}
      onNext={i > 0 ? () => setId(nights[i - 1].clientNightId) : undefined} />
  );
}

function SettingsTab() {
  const [plan, update] = usePlan();
  const nights = useNights();
  const [checkin, setCheckin] = useState(false);
  const [reminderNote, setReminderNote] = useState<string | null>(null);
  const setReminder = async (v: string) => {
    setReminderNote(null);
    if (v === 'off') { await cancelDailyReminder('snoring.bedtime'); update({ bedtimeReminder: null }); return; }
    const r = await setDailyReminder('snoring.bedtime', v, { title: 'Time to start your snoring recording', body: 'Plug in your phone, put it by the bed and tap Start.', screen: '/snoring' }).catch(() => 'unavailable' as const);
    if (r === 'on') update({ bedtimeReminder: v });
    else setReminderNote(r === 'denied' ? 'Notifications are off for the Companion. You can allow them in your phone’s Settings.' : 'Update the Companion app to get reminders.');
  };
  return (
    <>
      <Card>
        <Label>Bedtime reminder</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {BEDTIMES.map((b) => (
            <Button key={b} kind={(plan.bedtimeReminder ?? 'off') === b ? 'primary' : 'secondary'} title={b === 'off' ? 'Off' : clockLabel(b)} style={{ minWidth: 90 }} onPress={() => void setReminder(b)} />
          ))}
        </View>
        <Body muted>{reminderNote ?? 'A notification each evening to start tonight’s recording. Made on this phone; nothing is sent.'}</Body>
      </Card>
      <Card>
        <Label>Recordings of your snores</Label>
        <Segmented options={[{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }]} value={plan.clips ? 'on' : 'off'} onChange={(v) => update({ clips: v === 'on' })} />
        <Body muted>{plan.clips
          ? `Short recordings (up to ${MAX_CLIPS} a night) so you can tap the chart and hear yourself. Kept on this phone only, for ${KEEP_DAYS} days, then deleted. Never uploaded.`
          : 'Off: no sound is kept, only the numbers. You won’t be able to play your snores.'}</Body>
        <Label>Stop on its own</Label>
        <Segmented options={[{ value: '0', label: 'When I stop it' }, { value: '7', label: '7 h' }, { value: '8', label: '8 h' }, { value: '9', label: '9 h' }]}
          value={String(plan.stopAfterHours ?? 0)} onChange={(v) => update({ stopAfterHours: v === '0' ? null : Number(v) })} />
      </Card>
      <Card style={{ paddingVertical: 4 }}>
        <ListRow icon="help-buoy-outline" title="Take the quick check-in" sub="Four questions a doctor would ask" onPress={() => setCheckin((x) => !x)} />
        <ListRow icon="globe-outline" title="Your snoring in EmbraceHealthAI" sub="Every night on the web, and the ZQuiet comparison" onPress={() => Linking.openURL(`${MAIN_APP_URL}?view=sleep.snoring`)} />
        <ListRow icon="trash-outline" title="Delete every night from this phone" sub={`${nights.length} nights and their recordings`} last
          onPress={() => { for (const n of nights) deleteLocalNight(n.clientNightId); }} />
      </Card>
      {checkin && <CheckIn />}
      <Body muted style={{ textAlign: 'center', fontSize: 12 }}>{DISCLAIMER} Nights you delete here stay in your account until you delete them in EmbraceHealthAI › Sleep › Snoring Tracker.</Body>
    </>
  );
}

export function SnoringHome() {
  const s = useStyles();
  const session = useSession();
  const insets = useSafeAreaInsets();
  const { tab: start } = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(start && ['record', 'results', 'trends', 'learn', 'settings'].includes(start) ? start : 'record');
  const { refresh } = useCustomOptions();

  // Recordings older than seven days go when the tracker opens; the member's own factors and remedies are refreshed.
  // Nights already in the member's account show here too (a new phone, a reinstall).
  useEffect(() => { pruneClips(); void refresh(); void bringInAccountNights().catch(() => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // A night already recording (or the alarm ringing): go straight to it.
  useEffect(() => { if (session.phase === 'recording' || session.phase === 'alarm') router.replace('/snoring/live'); }, [session.phase]);

  return (
    <View style={s.page}>
      <ScrollView contentContainerStyle={s.pad} showsVerticalScrollIndicator={false}>
        {tab === 'record' && <RecordTab onTab={setTab} />}
        {tab === 'results' && <ResultsTab onTab={setTab} />}
        {tab === 'trends' && <TrendsTab />}
        {tab === 'learn' && <LearnTab />}
        {tab === 'settings' && <SettingsTab />}
      </ScrollView>
      <View style={{ paddingBottom: Math.max(0, insets.bottom - 12) }}>
        <TabBar tab={tab} onTab={setTab} />
      </View>
    </View>
  );
}
