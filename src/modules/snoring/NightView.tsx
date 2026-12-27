// ============================================================================
// One night: the timeline and player, then Summary / Breathing / Body / Insights.
// Used by the Results tab and by /snoring/report?id=…
// Not a medical test: breathing is shown in words, never as a diagnosis.
// ============================================================================

import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { mainApi } from '@/shell/api';
import { MAIN_APP_URL } from '@/shell/config';
import { shareFile } from '@/shell/media';
import { font, radius, themed, useTheme } from '@/shell/theme';
import { Body, Button, Card, Ionicons, Label, Segmented, Stat, Title } from '@/shell/ui';

import { KEEP_DAYS, type ClipInfo } from './clips';
import { breathingWord, loudnessWord } from './detector';
import { deleteLocalNight, removeClip, updateNight, useNights, type LocalNight } from './nights';
import { labelFor, useCustomOptions } from './options';
import { BandStrip, DotChart, HourBars, Legend, NightAxis, RankBars, ScaleBar } from './charts';
import { IndexRing, indexWord, summarize, Timeline } from './parts';
import { indexOf, insights, SNORE_RATE_STOPS, SNORE_RATE_WORDS, snoresPerHour } from './trends';

export const DISCLAIMER = 'This estimates snoring sounds. It doesn’t detect sleep apnea and isn’t a medical test.';

const useStyles = themed((t) => StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  sumRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sumIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: t.sunken, alignItems: 'center', justifyContent: 'center' },
  sumLabel: { fontSize: 13, color: t.dim, fontWeight: '600' },
  sumValue: { fontFamily: font.display, fontSize: 30, lineHeight: 34, color: t.text },
  date: { fontFamily: font.title, fontSize: 20, color: t.text, textAlign: 'center', flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  player: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: radius.tile, backgroundColor: t.sunken },
  playerTime: { fontFamily: font.display, fontSize: 26, color: t.text, flex: 1 },
  stars: { flexDirection: 'row', gap: 10 },
  note: { minHeight: 70, borderRadius: 12, backgroundColor: t.sunken, color: t.text, padding: 12, fontSize: 15, textAlignVertical: 'top' },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  editText: { flex: 1, gap: 2 },
  clip: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  clipText: { flex: 1, fontSize: 15, color: t.text },
  q: { gap: 6 },
  big: { fontFamily: font.display, fontSize: 44, lineHeight: 48, color: t.text },
}));

const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`);
const at = (startedAt: string, sec: number) => new Date(Date.parse(startedAt) + sec * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });

const QUESTIONS = [
  { key: 'witnessedPauses', text: 'Has anyone seen you stop breathing, or choke, while you sleep?' },
  { key: 'wakeGasping', text: 'Do you wake up gasping or choking?' },
  { key: 'daytimeSleepy', text: 'Are you often very sleepy during the day, even after a full night?' },
  { key: 'highBp', text: 'Have you been told you have high blood pressure?' },
] as const;
type Answers = Partial<Record<(typeof QUESTIONS)[number]['key'], boolean>>;

/** The weekly safety check-in. Any yes → talk to a clinician. */
export function CheckIn() {
  const s = useStyles();
  const t = useTheme();
  const [answers, setAnswers] = useState<Answers>({});
  const [result, setResult] = useState<{ suggested: boolean; title: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = QUESTIONS.every((q) => typeof answers[q.key] === 'boolean');
  const send = async () => {
    setBusy(true); setError(null);
    try { setResult(await mainApi('/sleep/snoring/checkin', { method: 'POST', body: answers })); }
    catch (e) { setError((e as Error).message || 'Couldn’t send. Try again when you have signal.'); }
    finally { setBusy(false); }
  };
  if (result) {
    return (
      <Card tone={result.suggested ? 'orange' : 'teal'}>
        <Title>{result.title}</Title>
        <Body>{result.message}</Body>
        {result.suggested && <Button title="See the home sleep test" onPress={() => Linking.openURL(`${MAIN_APP_URL}?view=sleep.order_test`)} />}
      </Card>
    );
  }
  return (
    <Card>
      <Title>A quick check-in</Title>
      <Body muted>Four questions a doctor would ask. Snoring with any of these is worth talking to someone about.</Body>
      {QUESTIONS.map((q) => (
        <View key={q.key} style={s.q}>
          <Body>{q.text}</Body>
          <Segmented options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]}
            value={answers[q.key] === true ? 'yes' : answers[q.key] === false ? 'no' : ('' as 'no')}
            onChange={(v) => setAnswers((a) => ({ ...a, [q.key]: v === 'yes' }))} />
        </View>
      ))}
      {error && <Body style={{ color: t.red }}>{error}</Body>}
      <Button title="Send" onPress={send} busy={busy} disabled={!done} />
    </Card>
  );
}

type Advice = { route: string; title: string; message: string; action?: { label: string; view: string } } | null;

/** What we suggest next (oral appliance, or a clinician), from the account. Never a diagnosis. */
function AdviceCard() {
  const [advice, setAdvice] = useState<Advice>(null);
  useEffect(() => { void mainApi<{ advice: Advice }>('/sleep/snoring/summary').then((r) => setAdvice(r.advice)).catch(() => undefined); }, []);
  if (!advice) return null;
  return (
    <Card tone={advice.route === 'clinician' ? 'orange' : 'teal'}>
      <Title>{advice.title}</Title>
      <Body>{advice.message}</Body>
      {advice.action && <Button title={advice.action.label} onPress={() => Linking.openURL(`${MAIN_APP_URL}?view=${advice.action?.view}`)} />}
    </Card>
  );
}

type BodyData = {
  hasData: boolean; howToConnect: string; source: string | null;
  heart: { resting: number | null; sleeping: number | null; average: number | null; low: number | null; high: number | null; hrvMs: number | null };
  oxygen: { average: number | null; low: number | null };
  breathingRate: number | null;
  sleep: { timeInBedMin: number | null; asleepMin: number | null; score: number | null; stages: { awake: number | null; rem: number | null; light: number | null; deep: number | null; efficiencyPct: number | null } | null } | null;
  /** Through the night, from the health record (minute from the start of the recording). Older servers leave these out. */
  minutes?: number;
  heartSeries?: { minute: number; value: number }[];
  oxygenSeries?: { minute: number; value: number }[];
  heartDip?: { pct: number; word: string } | null;
};

/** Heart rate, oxygen and sleep stages your watch synced to EmbraceHealthAI for this night. */
function BodyTab({ night }: { night: LocalNight }) {
  const s = useStyles();
  const t = useTheme();
  const [data, setData] = useState<BodyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void mainApi<BodyData>(`/sleep/snoring/body/${encodeURIComponent(night.clientNightId)}`).then(setData)
      .catch((e) => setError((e as Error).message || 'Couldn’t load your watch data. It may not have synced yet.'));
  }, [night.clientNightId]);
  if (error) return <Card><Body muted>{error}</Body></Card>;
  if (!data) return <Card><Body muted>Loading your watch data…</Body></Card>;
  if (!data.hasData) {
    return (
      <Card>
        <Title>No watch data for this night</Title>
        <Body muted>{data.howToConnect}</Body>
        <Button kind="secondary" title="Open Device Sync" onPress={() => Linking.openURL(`${MAIN_APP_URL}?view=account.sync`)} />
      </Card>
    );
  }
  const n = (x: number | null, unit = '') => (x === null ? '—' : `${Math.round(x)}${unit}`);
  const st = data.sleep?.stages;
  const minutes = data.minutes ?? night.report.monitoredMin + night.report.gapMin;
  const hr = data.heartSeries ?? [], ox = data.oxygenSeries ?? [];
  const hrMin = hr.length ? Math.max(30, Math.floor(Math.min(...hr.map((p) => p.value)) / 10) * 10 - 10) : 40;
  const hrMax = hr.length ? Math.ceil(Math.max(...hr.map((p) => p.value)) / 10) * 10 + 10 : 100;
  const total = st ? (st.awake ?? 0) + (st.rem ?? 0) + (st.light ?? 0) + (st.deep ?? 0) : 0;
  return (
    <>
      <Card>
        <Label>Heart rate</Label>
        <View style={s.row}>
          <Stat label="Resting" value={n(data.heart.resting)} />
          <Stat label="Asleep" value={n(data.heart.sleeping ?? data.heart.average)} />
          <Stat label="Range" value={data.heart.low !== null && data.heart.high !== null ? `${Math.round(data.heart.low)}–${Math.round(data.heart.high)}` : '—'} />
          <Stat label="HRV" value={n(data.heart.hrvMs, ' ms')} />
        </View>
        {hr.length >= 3 && (
          <>
            <DotChart points={hr} minutes={minutes} color={t.rose} min={hrMin} max={hrMax} label="Heart rate through the night" />
            <NightAxis startedAt={night.report.startedAt} minutes={minutes} />
          </>
        )}
        {data.heartDip && (
          <Body muted>{`Night-time dip: ${data.heartDip.pct}% below your daytime average (${data.heartDip.word.toLowerCase()}). Most people dip about 10–20% asleep.`}</Body>
        )}
      </Card>
      {(data.oxygen.average !== null || data.oxygen.low !== null || data.breathingRate !== null || ox.length > 0) && (
        <Card>
          <Label>Oxygen and breathing</Label>
          <View style={s.row}>
            <Stat label="Oxygen, average" value={n(data.oxygen.average, '%')} />
            <Stat label="Oxygen, lowest" value={n(data.oxygen.low, '%')} color={data.oxygen.low !== null && data.oxygen.low < 90 ? t.orange : undefined} />
            <Stat label="Breaths a minute" value={data.breathingRate === null ? '—' : String(Math.round(data.breathingRate * 10) / 10)} />
          </View>
          {ox.length >= 3 && (
            <>
              <DotChart points={ox} minutes={minutes} color={t.sky} min={85} max={100} low={95} high={100} label="Blood oxygen through the night" />
              <NightAxis startedAt={night.report.startedAt} minutes={minutes} />
            </>
          )}
          {data.oxygen.low !== null && data.oxygen.low < 90 && <Body muted>Your watch saw your oxygen dip below 90%. Watches can be off; if it happens often, mention it to a clinician.</Body>}
        </Card>
      )}
      {st && total > 0 && (
        <Card>
          <Label>Sleep stages</Label>
          <View style={{ flexDirection: 'row', height: 16, borderRadius: 8, overflow: 'hidden' }}>
            {([['awake', t.rose], ['rem', t.sky], ['light', t.cyan], ['deep', t.purple]] as const).map(([k, c]) => (
              <View key={k} style={{ width: `${((st[k] ?? 0) / total) * 100}%`, backgroundColor: c }} />
            ))}
          </View>
          <View style={s.row}>
            <Stat label="Awake" value={st.awake === null ? '—' : mins(st.awake)} color={t.rose} />
            <Stat label="REM" value={st.rem === null ? '—' : mins(st.rem)} color={t.sky} />
            <Stat label="Light" value={st.light === null ? '—' : mins(st.light)} color={t.cyan} />
            <Stat label="Deep" value={st.deep === null ? '—' : mins(st.deep)} color={t.purple} />
          </View>
          {st.efficiencyPct !== null && <Body muted>Asleep {st.efficiencyPct}% of your time in bed.</Body>}
        </Card>
      )}
      <Body muted style={{ fontSize: 12 }}>From {data.source === 'google_health' ? 'Google Health' : data.source === 'fitbit' ? 'Fitbit' : data.source === 'apple_health' ? 'Apple Health' : 'your watch'}, synced to EmbraceHealthAI.</Body>
    </>
  );
}

type Sub = 'summary' | 'breathing' | 'body' | 'insights';

export function NightView({ night, onPrev, onNext }: { night: LocalNight; onPrev?: () => void; onNext?: () => void }) {
  const s = useStyles();
  const t = useTheme();
  const nights = useNights();
  const { saved } = useCustomOptions();
  const [sub, setSub] = useState<Sub>('summary');
  const [note, setNote] = useState<string | null>(null);
  const [clip, setClip] = useState<ClipInfo | null>(null);
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const r = night.report;
  const index = indexOf(night);
  const band = r.timeline?.band ?? [];
  const word = breathingWord(r.breathing?.interruptions ?? 0, r.monitoredMin);
  const perHour = snoresPerHour(night);
  const series = r.breathing?.series;
  const nightMin = r.monitoredMin + r.gapMin;
  const ranked = insights(nights, (k, key) => labelFor(saved, k, key));
  const bars = ranked.filter((x) => (x.kind === 'factor' || x.kind === 'remedy') && x.pct != null && x.key && x.label);

  const play = (c: ClipInfo) => { setClip(c); player.replace({ uri: c.file }); player.seekTo(0); player.play(); };
  const pick = (sec: number) => {
    if (!night.clips.length) { Alert.alert('No recordings for this night', 'Turn on recordings in Settings to hear your snores next time.'); return; }
    const near = [...night.clips].sort((a, b) => Math.abs(a.atSec - sec) - Math.abs(b.atSec - sec))[0];
    play(near);
  };
  const step = (dir: 1 | -1) => {
    if (!clip) return;
    const i = night.clips.findIndex((c) => c.file === clip.file);
    const next = night.clips[i + dir];
    if (next) play(next);
  };

  return (
    <View style={{ gap: 14 }}>
      <View style={s.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Earlier night" disabled={!onPrev} onPress={onPrev} hitSlop={12}>
          <Ionicons name="chevron-back" size={26} color={onPrev ? t.accent : t.faint} />
        </Pressable>
        <Text style={s.date}>{new Date(r.endedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Later night" disabled={!onNext} onPress={onNext} hitSlop={12}>
          <Ionicons name="chevron-forward" size={26} color={onNext ? t.accent : t.faint} />
        </Pressable>
      </View>

      <Card>
        <Timeline band={band} db={r.timeline?.db ?? []} startedAt={r.startedAt} markerSec={clip?.atSec ?? null} onPick={pick} />
        {clip && (
          <View style={s.player}>
            <Pressable accessibilityRole="button" accessibilityLabel="Previous snore" onPress={() => step(-1)}><Ionicons name="play-back" size={26} color={t.text} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause' : 'Play'} onPress={() => (status.playing ? player.pause() : player.play())}>
              <Ionicons name={status.playing ? 'pause-circle' : 'play-circle'} size={40} color={t.accent} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Next snore" onPress={() => step(1)}><Ionicons name="play-forward" size={26} color={t.text} /></Pressable>
            <Text style={s.playerTime}>{at(r.startedAt, clip.atSec)}</Text>
            <Text style={{ color: t.dim }}>{loudnessWord(clip.peakDb)}</Text>
          </View>
        )}
        {!clip && night.clips.length > 0 && <Body muted>Tap the chart to hear the snore nearest that moment.</Body>}
        {r.gapMin > 0 && <Body muted>{mins(r.gapMin)} wasn’t heard (a call or the phone pausing the app).</Body>}
      </Card>

      <Segmented<Sub> options={[{ value: 'summary', label: 'Summary' }, { value: 'breathing', label: 'Breathing' }, { value: 'body', label: 'Body' }, { value: 'insights', label: 'Insights' }]}
        value={sub} onChange={setSub} />

      {sub === 'summary' && (
        <>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1, gap: 14 }}>
                <View style={s.sumRow}><View style={s.sumIcon}><Ionicons name="bed-outline" size={24} color={t.text} /></View>
                  <View><Text style={s.sumLabel}>Time in bed</Text><Text style={s.sumValue}>{mins((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000)}</Text></View></View>
                <View style={s.sumRow}><View style={s.sumIcon}><Ionicons name="pulse-outline" size={24} color={t.text} /></View>
                  <View><Text style={s.sumLabel}>Time snoring</Text><Text style={s.sumValue}>{mins(r.snoreMin)} · {Math.round(r.snorePct)}%</Text></View></View>
                {word && <View style={s.sumRow}><View style={s.sumIcon}><Ionicons name="leaf-outline" size={24} color={t.text} /></View>
                  <View><Text style={s.sumLabel}>Breathing</Text><Text style={[s.sumValue, { fontSize: 22 }]}>{word}</Text></View></View>}
              </View>
              <IndexRing value={index} />
            </View>
            <Body muted>{indexWord(index)}. The Snore Index weighs how long and how loudly you snored (0–100).</Body>
          </Card>
          {perHour !== null && (
            <Card>
              <Label>Snores an hour</Label>
              <Text style={s.big}>{Math.round(perHour)}</Text>
              <ScaleBar value={perHour} stops={SNORE_RATE_STOPS} words={SNORE_RATE_WORDS} colors={[t.green, t.amber, t.orange, t.red]} max={200} />
              <Body muted>Minimal under 15 an hour, light under 60, moderate under 150, heavy above.</Body>
            </Card>
          )}
          <Card>
            <View style={s.row}>
              <Stat label="Snores" value={String(r.eventCount)} />
              <Stat label="Longest run" value={mins(r.longestEventSec / 60)} />
              <Stat label="Usual loudness" value={loudnessWord(r.avgIntensityDb)} />
              <Stat label="Loudest" value={loudnessWord(r.peakIntensityDb)} />
            </View>
            <Body muted>Loudness is compared with your room’s quiet level, not a sound meter. It can’t tell whose snoring it hears.</Body>
          </Card>
          <Card style={{ paddingVertical: 4 }}>
            <Pressable style={s.editRow} accessibilityRole="button" onPress={() => router.push({ pathname: '/snoring/pick', params: { kind: 'remedy', night: night.clientNightId } })}>
              <Ionicons name="medkit-outline" size={24} color={t.accent} />
              <View style={s.editText}><Label>Remedies</Label><Body>{summarize(night.remedies.map((k) => labelFor(saved, 'remedy', k)))}</Body></View>
              <Ionicons name="chevron-forward" size={20} color={t.faint} />
            </Pressable>
            <Pressable style={s.editRow} accessibilityRole="button" onPress={() => router.push({ pathname: '/snoring/pick', params: { kind: 'factor', night: night.clientNightId } })}>
              <Ionicons name="list-outline" size={24} color={t.accent} />
              <View style={s.editText}><Label>Factors</Label><Body>{summarize(night.factors.map((k) => labelFor(saved, 'factor', k)))}</Body></View>
              <Ionicons name="chevron-forward" size={20} color={t.faint} />
            </Pressable>
          </Card>
          <Card>
            <Label>Bed partner’s rating</Label>
            <View style={s.stars}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} of 5`} onPress={() => updateNight(night.clientNightId, { partnerRating: night.partnerRating === n ? null : n })}>
                  <Ionicons name={night.partnerRating !== null && n <= night.partnerRating ? 'star' : 'star-outline'} size={30} color={t.amber} />
                </Pressable>
              ))}
            </View>
            <Body muted>1 = peaceful night, 5 = kept them awake.</Body>
            <Label>Sleep notes</Label>
            <TextInput style={s.note} multiline maxLength={500} placeholder="Anything about last night" placeholderTextColor={t.faint}
              value={note ?? night.note} onChangeText={setNote}
              onBlur={() => { if (note !== null && note !== night.note) updateNight(night.clientNightId, { note }); }} />
          </Card>
          {night.clips.length > 0 && (
            <Card>
              <Label>{`Recordings (${night.clips.length}, on this phone only)`}</Label>
              {night.clips.slice(0, 30).map((c) => (
                <View key={c.file} style={s.clip}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Play" onPress={() => play(c)}><Ionicons name="play-circle" size={30} color={t.accent} /></Pressable>
                  <Text style={s.clipText}>{at(r.startedAt, c.atSec)} · {loudnessWord(c.peakDb)}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel="Save or share" onPress={() => void shareFile(c.file, 'audio/wav').catch(() => undefined)}><Ionicons name="share-outline" size={22} color={t.dim} /></Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Delete recording" onPress={() => { if (clip?.file === c.file) { player.pause(); setClip(null); } removeClip(night.clientNightId, c.file); }}><Ionicons name="trash-outline" size={20} color={t.dim} /></Pressable>
                </View>
              ))}
              {night.clips.length > 30 && <Body muted>{`Tap the chart to hear the other ${night.clips.length - 30}.`}</Body>}
              <Body muted>{`Deleted after ${KEEP_DAYS} days. To keep one, tap share and choose Save to Files, then iCloud Drive (on Android, Files or Google Drive).`}</Body>
            </Card>
          )}
          <Button kind="ghost" title="Delete this night from this phone" onPress={() => Alert.alert('Delete this night?', 'It’s removed from this phone. To remove it from your account too, delete it in EmbraceHealthAI › Sleep › Snoring Tracker.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => { player.pause(); deleteLocalNight(night.clientNightId); } },
          ])} />
        </>
      )}

      {sub === 'breathing' && (
        <>
          <Card>
            <Label>Breathing rate</Label>
            <Text style={s.big}>{r.breathing?.rateBrpm != null ? `${r.breathing.rateBrpm} a minute` : '—'}</Text>
            <Body muted>{r.breathing?.rateBrpm == null ? 'We couldn’t hear a steady rhythm this night. Quiet breathing often doesn’t reach the microphone.'
              : r.breathing.rateBrpm >= 12 && r.breathing.rateBrpm <= 20 ? 'Typical for an adult asleep (about 12–20).'
                : 'Outside the usual 12–20 for an adult asleep. One night on its own means little.'}</Body>
            {series && series.rate.some((x) => x !== null) && (
              <>
                <DotChart points={series.rate.flatMap((v, i) => (v === null ? [] : [{ minute: i * 10 + 5, value: v }]))} minutes={nightMin}
                  color={t.accent} min={6} max={30} low={12} high={20} label="Breathing rate through the night" />
                <NightAxis startedAt={r.startedAt} minutes={nightMin} />
                <Body muted>Each dot is 10 minutes. The shaded band is the usual 12–20.</Body>
              </>
            )}
          </Card>
          {series && series.flow.length > 0 && (
            <Card>
              <Label>Breathing through the night</Label>
              <BandStrip codes={series.flow} colors={{ 0: t.green, 1: t.amber, 2: t.orange }} label="Breathing each minute: normal, reduced or low" />
              <NightAxis startedAt={r.startedAt} minutes={series.flow.length} />
              <Legend items={[['Steady', t.green], ['Pause in the sound', t.amber], ['Interruption', t.orange], ['Not heard', t.sunken]]} />
              <Body muted>Only breathing loud enough to hear counts. Quiet breathing shows as not heard, which is normal.</Body>
            </Card>
          )}
          {series && series.disturb.length > 0 && (
            <Card>
              <Label>Interruptions each hour</Label>
              <HourBars values={series.disturb} startedAt={r.startedAt} color={t.orange} label="Breathing interruptions in each hour" />
              <Body muted>{series.disturb.every((x) => x === 0) ? 'None this night.'
                : `${series.disturb.reduce((a, b) => a + b, 0)} in all, most around ${new Date(Date.parse(r.startedAt) + series.disturb.indexOf(Math.max(...series.disturb)) * 3600_000).toLocaleTimeString(undefined, { hour: 'numeric' })}.`}</Body>
            </Card>
          )}
          {!series && <Body muted>Charts of your breathing through the night start with your next recording.</Body>}
          <Card>
            <Label>Breathing rhythm</Label>
            <Text style={s.big}>{word ?? '—'}</Text>
            {r.breathing?.steadyPct != null && <Body>Steady for {r.breathing.steadyPct}% of your snoring.</Body>}
            <Body muted>“Interruptions” are pauses in your breathing sounds followed by a louder breath. Many things cause them, including rolling over. This isn’t a medical test and can’t tell you whether you have a sleep condition. If it shows interruptions on several nights, talk to a clinician.</Body>
          </Card>
          <AdviceCard />
          <CheckIn />
        </>
      )}

      {sub === 'body' && <BodyTab night={night} />}

      {sub === 'insights' && (
        <Card>
          <Title>What changes your snoring</Title>
          {bars.length > 0 && (
            <RankBars items={bars.map((x) => ({ key: `${x.kind}-${x.key}`, label: x.label ?? '', pct: x.pct ?? 0,
              sub: `${x.kind === 'remedy' ? 'Remedy' : 'Factor'} · ${x.nightsWith} nights with, ${x.nightsWithout} without` }))} />
          )}
          {ranked.filter((x) => !bars.includes(x)).map((x, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
              <Ionicons name={x.kind === 'remedy' ? 'medkit-outline' : x.kind === 'factor' ? 'list-outline' : 'bulb-outline'} size={20} color={t.accent} />
              <Body style={{ flex: 1 }}>{x.text}</Body>
            </View>
          ))}
          <Body muted>From the nights on this phone. A pattern needs at least two nights with and two without.</Body>
        </Card>
      )}

      <Body muted style={{ textAlign: 'center', fontSize: 12 }}>{DISCLAIMER}</Body>
    </View>
  );
}
