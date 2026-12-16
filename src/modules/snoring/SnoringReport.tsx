// ============================================================================
// The morning report for one night, and the member's own answers about it.
// ============================================================================

import { useAudioPlayer } from 'expo-audio';
import * as Linking from 'expo-linking';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { mainApi } from '@/shell/api';
import { MAIN_APP_URL } from '@/shell/config';
import { shareFile } from '@/shell/media';
import { font, radius, themed, useTheme } from '@/shell/theme';
import { Body, Button, Card, Ionicons, Label, Screen, Segmented, Stat, Title } from '@/shell/ui';

import { KEEP_DAYS } from './clips';
import { loudnessWord } from './detector';
import { deleteLocalNight, recentAverage, removeClip, TAGS, updateNight, useNight, useNights, type TagKey } from './nights';
import { DISCLAIMER } from './SnoringHome';

const useStyles = themed((t) => StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 110 },
  barCol: { flex: 1, alignItems: 'center', gap: 4 },
  barTrack: { width: '100%', height: 84, borderRadius: 6, backgroundColor: t.sunken, justifyContent: 'flex-end', overflow: 'hidden' },
  barFill: { width: '100%', backgroundColor: t.indigo },
  barText: { fontSize: 11, color: t.dim },
  band: { flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden', backgroundColor: t.sunken },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.button, backgroundColor: t.sunken },
  chipOn: { backgroundColor: t.accent },
  chipText: { fontSize: 14, fontWeight: '700', color: t.text },
  chipTextOn: { color: t.onAccent },
  stars: { flexDirection: 'row', gap: 10 },
  note: { minHeight: 70, borderRadius: 12, backgroundColor: t.sunken, color: t.text, padding: 12, fontSize: 15, textAlignVertical: 'top' },
  clip: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  clipText: { flex: 1, fontSize: 15, color: t.text },
  big: { fontFamily: font.display, fontSize: 64, lineHeight: 66, color: t.text },
  q: { gap: 6 },
}));

const mins = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`);
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

const QUESTIONS = [
  { key: 'witnessedPauses', text: 'Has anyone seen you stop breathing, or choke, while you sleep?' },
  { key: 'wakeGasping', text: 'Do you wake up gasping or choking?' },
  { key: 'daytimeSleepy', text: 'Are you often very sleepy during the day, even after a full night?' },
  { key: 'highBp', text: 'Have you been told you have high blood pressure?' },
] as const;
type Answers = Partial<Record<(typeof QUESTIONS)[number]['key'], boolean>>;

function CheckIn() {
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

function ClipRow({ nightId, file, atSec, peakDb, startedAt }: { nightId: string; file: string; atSec: number; peakDb: number; startedAt: string }) {
  const s = useStyles();
  const t = useTheme();
  const player = useAudioPlayer(file);
  const at = new Date(Date.parse(startedAt) + atSec * 1000);
  return (
    <View style={s.clip}>
      <Pressable accessibilityRole="button" accessibilityLabel="Play" onPress={() => { player.seekTo(0); player.play(); }}>
        <Ionicons name="play-circle" size={34} color={t.accent} />
      </Pressable>
      <Text style={s.clipText}>{at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} · {loudnessWord(peakDb)}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Save or share" onPress={() => void shareFile(file, 'audio/wav').catch(() => undefined)}>
        <Ionicons name="share-outline" size={24} color={t.dim} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Delete clip" onPress={() => removeClip(nightId, file)}>
        <Ionicons name="trash-outline" size={22} color={t.dim} />
      </Pressable>
    </View>
  );
}

export function SnoringReport() {
  const s = useStyles();
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const night = useNight(typeof id === 'string' ? id : null);
  const nights = useNights();
  const [note, setNote] = useState<string | null>(null);

  if (!night) return <Screen><Card><Body>That night isn’t on this phone any more.</Body><Button title="Back" onPress={() => router.replace('/snoring')} /></Card></Screen>;
  const r = night.report;
  const prior = recentAverage(nights, night.clientNightId);
  const maxHour = Math.max(1, ...r.hourly.map((h) => h.snoreMin));
  const total = Math.max(1, r.intensityBands.quiet + r.intensityBands.light + r.intensityBands.loud + r.intensityBands.very_loud);
  const toggleTag = (k: TagKey) => updateNight(night.clientNightId, { tags: night.tags.includes(k) ? night.tags.filter((x) => x !== k) : [...night.tags, k] });

  return (
    <Screen>
      <Card>
        <Label>{new Date(r.endedAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</Label>
        <Text style={s.big}>{r.snorePct}%</Text>
        <Body>of the night snoring · {mins(r.snoreMin)} of {mins(r.monitoredMin)} listened</Body>
        {prior !== null && <Body muted>Your recent nights averaged {prior}%.</Body>}
        {r.gapMin > 0 && <Body muted>{mins(r.gapMin)} wasn’t heard (a call or the phone pausing the app).</Body>}
      </Card>

      <Card>
        <View style={s.row}>
          <Stat label="Snores" value={String(r.eventCount)} />
          <Stat label="Longest run" value={mins(r.longestEventSec / 60)} />
          <Stat label="Usual loudness" value={loudnessWord(r.avgIntensityDb)} />
          <Stat label="Loudest" value={loudnessWord(r.peakIntensityDb)} />
        </View>
        <Body muted>Loudness is compared with your room’s quiet level, not a sound meter. It can’t tell whose snoring it hears.</Body>
        <View style={s.band}>
          {([['light', t.sky], ['loud', t.amber], ['very_loud', t.red]] as const).map(([k, c]) => (
            <View key={k} style={{ width: `${(r.intensityBands[k] / total) * 100}%`, backgroundColor: c }} />
          ))}
        </View>
        <Body muted>Light {mins(r.intensityBands.light)} · Loud {mins(r.intensityBands.loud)} · Very loud {mins(r.intensityBands.very_loud)}</Body>
      </Card>

      {r.hourly.length > 0 && (
        <Card>
          <Label>Snoring by hour</Label>
          <View style={s.bars}>
            {r.hourly.map((h) => (
              <View key={h.hour} style={s.barCol}>
                <View style={s.barTrack}><View style={[s.barFill, { height: `${(h.snoreMin / maxHour) * 100}%` }]} /></View>
                <Text style={s.barText}>{clock(h.hour).replace(/:00/, '')}</Text>
              </View>
            ))}
          </View>
        </Card>
      )}

      <Card>
        <Label>Did you wear ZQuiet?</Label>
        <Segmented options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'skip', label: 'Not using it' }]}
          value={night.woreZquiet === true ? 'yes' : night.woreZquiet === false ? 'no' : 'skip'}
          onChange={(v) => updateNight(night.clientNightId, { woreZquiet: v === 'yes' ? true : v === 'no' ? false : null })} />
        <Label>Bed partner’s rating</Label>
        <View style={s.stars}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable key={n} accessibilityRole="button" accessibilityLabel={`${n} of 5`} onPress={() => updateNight(night.clientNightId, { partnerRating: night.partnerRating === n ? null : n })}>
              <Ionicons name={night.partnerRating !== null && n <= night.partnerRating ? 'star' : 'star-outline'} size={30} color={t.amber} />
            </Pressable>
          ))}
        </View>
        <Body muted>1 = peaceful night, 5 = kept them awake.</Body>
        <Label>Anything different last night?</Label>
        <View style={s.chips}>
          {TAGS.map((g) => {
            const on = night.tags.includes(g.key);
            return (
              <Pressable key={g.key} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => toggleTag(g.key)} style={[s.chip, on && s.chipOn]}>
                <Text style={[s.chipText, on && s.chipTextOn]}>{g.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <TextInput style={s.note} multiline maxLength={500} placeholder="Notes (optional)" placeholderTextColor={t.faint}
          value={note ?? night.note} onChangeText={setNote}
          onBlur={() => { if (note !== null && note !== night.note) updateNight(night.clientNightId, { note }); }} />
      </Card>

      {night.clips.length > 0 && (
        <Card>
          <Label>Loudest moments (on this phone only)</Label>
          {night.clips.map((c) => <ClipRow key={c.file} nightId={night.clientNightId} startedAt={r.startedAt} {...c} />)}
          <Body muted>Deleted after {KEEP_DAYS} days. To keep one, tap the share button and choose Save to Files, then iCloud Drive (on Android, Files or Google Drive).</Body>
        </Card>
      )}

      <CheckIn />

      <Button kind="ghost" title="Delete this night from this phone" onPress={() => Alert.alert('Delete this night?', 'It’s removed from this phone. To remove it from your account too, delete it in EmbraceHealthAI › Sleep › Snoring Tracker.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => { deleteLocalNight(night.clientNightId); router.replace('/snoring'); } },
      ])} />
      <Body muted style={{ textAlign: 'center', fontSize: 12 }}>{DISCLAIMER}</Body>
    </Screen>
  );
}
