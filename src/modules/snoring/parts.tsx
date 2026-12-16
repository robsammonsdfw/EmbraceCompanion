// ============================================================================
// Pieces the Snoring Tracker screens share: the bottom tabs, the night
// timeline, the Snore Index ring and the factor / remedy grid.
// Colours come from the theme (CLAUDE.md "Look: light and dark").
// ============================================================================

import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';

import { font, radius, themed, useTheme, type Palette } from '@/shell/theme';
import { Body, Button, Ionicons, type IconName } from '@/shell/ui';

import type { Option } from './options';

export type Tab = 'record' | 'results' | 'trends' | 'learn' | 'settings';
export const TABS: { key: Tab; label: string; icon: IconName }[] = [
  { key: 'record', label: 'Record', icon: 'mic-outline' },
  { key: 'results', label: 'Results', icon: 'play-circle-outline' },
  { key: 'trends', label: 'Trends', icon: 'stats-chart-outline' },
  { key: 'learn', label: 'Learn', icon: 'book-outline' },
  { key: 'settings', label: 'Settings', icon: 'settings-outline' },
];

/** Timeline colours, by band code (-1 not heard … 4 other noise). */
export const bandColor = (t: Palette, b: number) =>
  b === 1 ? t.cyan : b === 2 ? t.amber : b === 3 ? t.orange : b === 4 ? t.faint : b === 0 ? t.line : 'transparent';
export const BAND_NAMES: [number, string][] = [[0, 'Quiet'], [1, 'Light'], [2, 'Loud'], [3, 'Very loud'], [4, 'Noise']];

const useStyles = themed((t) => StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line, backgroundColor: t.card, paddingBottom: 18, paddingTop: 8 },
  tab: { flex: 1, alignItems: 'center', gap: 2 },
  tabText: { fontSize: 11, fontWeight: '700', color: t.dim },
  tabOn: { color: t.accent },
  chart: { height: 150, flexDirection: 'row', alignItems: 'flex-end', gap: 0 },
  axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  axisText: { fontSize: 11, color: t.dim, fontVariant: ['tabular-nums'] },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendSwatch: { width: 4, height: 14, borderRadius: 2 },
  legendText: { fontSize: 13, color: t.text },
  marker: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: t.accent },
  ring: { width: 150, height: 150, borderRadius: 75, borderWidth: 12, alignItems: 'center', justifyContent: 'center' },
  ringNum: { fontFamily: font.display, fontSize: 56, lineHeight: 60, color: t.text },
  ringLabel: { fontSize: 13, fontWeight: '700', color: t.dim },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 18 },
  cell: { width: '25%', alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  circle: { width: 66, height: 66, borderRadius: 33, alignItems: 'center', justifyContent: 'center', backgroundColor: t.sunken },
  circleOn: { backgroundColor: t.accentSoft, borderWidth: 2, borderColor: t.accent },
  tick: { position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' },
  star: { position: 'absolute', left: -2, top: -2, width: 22, height: 22, borderRadius: 11, backgroundColor: t.amber, alignItems: 'center', justifyContent: 'center' },
  cellText: { fontSize: 12, textAlign: 'center', color: t.text },
  search: { borderRadius: radius.button, backgroundColor: t.sunken, color: t.text, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16 },
}));

export function TabBar({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const s = useStyles();
  const t = useTheme();
  return (
    <View style={s.bar} accessibilityRole="tablist">
      {TABS.map((x) => {
        const on = x.key === tab;
        return (
          <Pressable key={x.key} style={s.tab} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onTab(x.key)}>
            <Ionicons name={x.icon} size={24} color={on ? t.accent : t.dim} />
            <Text style={[s.tabText, on && s.tabOn]}>{x.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * The night, one thin bar per minute. Tap anywhere to hear the snore nearest
 * that moment (onPick gets the second of the night).
 */
export function Timeline({ band, db, startedAt, markerSec, onPick }: { band: number[]; db: number[]; startedAt: string; markerSec?: number | null; onPick?: (sec: number) => void }) {
  const s = useStyles();
  const t = useTheme();
  const [width, setWidth] = useState(0);
  const start = Date.parse(startedAt);
  const minutes = Math.max(1, band.length);
  const tap = (e: GestureResponderEvent) => { if (width > 0 && onPick) onPick(Math.max(0, Math.min(minutes * 60, (e.nativeEvent.locationX / width) * minutes * 60))); };
  if (!band.length) return <Body muted>This night was recorded before the timeline was added.</Body>;
  return (
    <View>
      <Pressable onPress={tap} onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} accessibilityRole="adjustable" accessibilityLabel="Your night, minute by minute. Tap to play the snore nearest that moment.">
        <View style={s.chart}>
          {band.map((b, i) => (
            <View key={i} style={{ flex: 1, height: `${b < 0 ? 0 : b === 0 ? 6 : b === 4 ? 18 : Math.min(100, 28 + (db[i] ?? 0) * 2.6)}%`, backgroundColor: bandColor(t, b) }} />
          ))}
        </View>
        {markerSec != null && <View style={[s.marker, { left: `${(markerSec / (minutes * 60)) * 100}%` }]} />}
      </Pressable>
      <View style={s.axis}>
        <Text style={s.axisText}>{clock(start)}</Text>
        <Text style={s.axisText}>{clock(start + (minutes / 2) * 60_000)}</Text>
        <Text style={s.axisText}>{clock(start + minutes * 60_000)}</Text>
      </View>
      <View style={s.legend}>
        {BAND_NAMES.map(([b, name]) => (
          <View key={b} style={s.legendItem}><View style={[s.legendSwatch, { backgroundColor: b === 0 ? t.dim : bandColor(t, b) }]} /><Text style={s.legendText}>{name}</Text></View>
        ))}
      </View>
    </View>
  );
}

/** Index colour: quiet green, moderate amber, loud orange. */
export const indexColor = (t: Palette, i: number) => (i < 10 ? t.green : i < 25 ? t.amber : t.orange);
export const indexWord = (i: number) => (i < 10 ? 'Quiet night' : i < 25 ? 'Some snoring' : i < 50 ? 'Loud night' : 'Very loud night');

export function IndexRing({ value, label = 'Snore Index' }: { value: number; label?: string }) {
  const s = useStyles();
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 6 }}>
      <View style={[s.ring, { borderColor: indexColor(t, value) }]}><Text style={s.ringNum}>{value}</Text></View>
      <Text style={s.ringLabel}>{label}</Text>
    </View>
  );
}

/** The round-icon grid for factors and remedies, with search and "Create new". */
export function OptionGrid({ options, selected, onToggle, onCreate }: { options: Option[]; selected: string[]; onToggle: (key: string) => void; onCreate?: (label: string) => Promise<void> }) {
  const s = useStyles();
  const t = useTheme();
  const [q, setQ] = useState('');
  const [newName, setNewName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = options.filter((o) => !q.trim() || o.label.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <View style={{ gap: 16 }}>
      <TextInput style={s.search} placeholder="Search" placeholderTextColor={t.faint} value={q} onChangeText={setQ} returnKeyType="search" />
      <View style={s.grid}>
        {shown.map((o) => {
          const on = selected.includes(o.key);
          return (
            <Pressable key={o.key} style={s.cell} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={o.label} onPress={() => onToggle(o.key)}>
              <View style={[s.circle, on && s.circleOn]}>
                <Ionicons name={o.icon} size={30} color={on ? t.accent : t.text} />
                {o.featured && <View style={s.star}><Ionicons name="star" size={13} color="#FFFFFF" /></View>}
                {on && <View style={s.tick}><Ionicons name="checkmark" size={16} color={t.onAccent} /></View>}
              </View>
              <Text style={s.cellText} numberOfLines={2}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {onCreate && (newName === null
        ? <Button kind="secondary" icon="add" title="Create new" onPress={() => setNewName('')} />
        : (
          <View style={{ gap: 8 }}>
            <TextInput style={s.search} placeholder="Name it (up to 40 letters)" placeholderTextColor={t.faint} value={newName} maxLength={40} onChangeText={setNewName} autoFocus />
            <Button title="Add" busy={busy} disabled={!newName.trim()} onPress={async () => {
              setBusy(true);
              try { await onCreate(newName.trim()); setNewName(null); } finally { setBusy(false); }
            }} />
          </View>
        ))}
    </View>
  );
}

/** "Alcohol, Blocked nose +2" */
export const summarize = (labels: string[], none = 'None') => (labels.length === 0 ? none : labels.length <= 2 ? labels.join(', ') : `${labels.slice(0, 2).join(', ')} +${labels.length - 2}`);
