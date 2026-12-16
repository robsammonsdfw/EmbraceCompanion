// ============================================================================
// Trends: the Snore Index by day, week or month, stacked by loudness, filtered
// by any factor or remedy ("nights with ZQuiet"). From the nights on this phone.
// ============================================================================

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { font, radius, themed, useTheme } from '@/shell/theme';
import { Body, Card, Ionicons, Label, Segmented, Stat, Title } from '@/shell/ui';

import { useNights } from './nights';
import { labelFor, optionsFrom, useCustomOptions } from './options';
import { IndexRing } from './parts';
import { buckets, type By } from './trends';

const useStyles = themed((t) => StyleSheet.create({
  chart: { height: 190, flexDirection: 'row', alignItems: 'flex-end', gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line },
  col: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' },
  stack: { width: '72%', borderTopLeftRadius: 4, borderTopRightRadius: 4, overflow: 'hidden', justifyContent: 'flex-end' },
  colLabel: { fontSize: 10, color: t.dim, marginTop: 4, textAlign: 'center' },
  avgLine: { position: 'absolute', left: 0, right: 0, borderTopWidth: 1, borderStyle: 'dashed', borderTopColor: t.dim },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.button, backgroundColor: t.sunken, flexDirection: 'row', alignItems: 'center', gap: 6 },
  chipOn: { backgroundColor: t.accent },
  chipText: { fontSize: 13, fontWeight: '700', color: t.text },
  chipTextOn: { color: t.onAccent },
  big: { fontFamily: font.display, fontSize: 30, color: t.text },
}));

type Filter = { kind: 'factor' | 'remedy'; key: string } | null;

export function TrendsTab() {
  const s = useStyles();
  const t = useTheme();
  const nights = useNights();
  const { saved } = useCustomOptions();
  const [by, setBy] = useState<By>('day');
  const [filter, setFilter] = useState<Filter>(null);
  const [showFilters, setShowFilters] = useState(false);
  const data = buckets(nights, by, filter);
  const top = Math.max(10, ...data.buckets.map((b) => (b.parts.light + b.parts.loud + b.parts.very_loud) || (b.index ?? 0)));
  const used = (kind: 'factor' | 'remedy') => optionsFrom(saved, kind).filter((o) => nights.some((n) => (kind === 'factor' ? n.factors : n.remedies).includes(o.key)));
  const last = data.buckets[data.buckets.length - 1];

  return (
    <>
      <Card>
        <Title>Snore Index</Title>
        <Segmented<By> options={[{ value: 'day', label: 'Days' }, { value: 'week', label: 'Weeks' }, { value: 'month', label: 'Months' }]} value={by} onChange={setBy} />
        {data.buckets.length === 0
          ? <Body muted>{filter ? 'No nights with that yet.' : 'Your nights will show here.'}</Body>
          : (
            <View>
              <View style={s.chart}>
                {data.average !== null && <View style={[s.avgLine, { bottom: `${(data.average / top) * 100}%` }]} />}
                {data.buckets.map((b) => {
                  const total = b.parts.light + b.parts.loud + b.parts.very_loud;
                  return (
                    <View key={b.key} style={s.col}>
                      <View style={[s.stack, { height: `${Math.min(100, ((total || (b.index ?? 0)) / top) * 100)}%` }]}>
                        <View style={{ flex: b.parts.very_loud || 0, backgroundColor: t.orange }} />
                        <View style={{ flex: b.parts.loud || 0, backgroundColor: t.amber }} />
                        <View style={{ flex: b.parts.light || (total ? 0 : 1), backgroundColor: t.cyan }} />
                      </View>
                    </View>
                  );
                })}
              </View>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {data.buckets.map((b) => <Text key={b.key} style={[s.colLabel, { flex: 1 }]} numberOfLines={1}>{b.label}</Text>)}
              </View>
            </View>
          )}
        <Body muted>Teal light, amber loud, orange very loud. The dashed line is your average.</Body>
      </Card>

      {last && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
            <View style={{ flex: 1, gap: 10 }}>
              <Label>{by === 'day' ? 'Last night' : by === 'week' ? 'This week' : 'This month'}</Label>
              <Stat label="Nights" value={String(last.nights)} />
              <Stat label="Change" value={data.change === null ? '—' : `${data.change > 0 ? '+' : ''}${data.change}`} color={data.change === null ? undefined : data.change > 0 ? t.orange : t.green} />
            </View>
            <IndexRing value={Math.round(last.index ?? 0)} />
          </View>
        </Card>
      )}

      <Card>
        <Pressable style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} accessibilityRole="button" onPress={() => setShowFilters((x) => !x)}>
          <Ionicons name="funnel-outline" size={20} color={t.accent} />
          <Label style={{ flex: 1 }}>{filter ? `Only nights with ${labelFor(saved, filter.kind, filter.key).toLowerCase()}` : 'All nights'}</Label>
          <Ionicons name={showFilters ? 'chevron-up' : 'chevron-down'} size={20} color={t.dim} />
        </Pressable>
        {showFilters && (
          <View style={{ gap: 10 }}>
            <View style={s.chips}>
              <Pressable style={[s.chip, !filter && s.chipOn]} onPress={() => setFilter(null)}><Text style={[s.chipText, !filter && s.chipTextOn]}>All nights</Text></Pressable>
            </View>
            {(['remedy', 'factor'] as const).map((kind) => used(kind).length > 0 && (
              <View key={kind} style={{ gap: 6 }}>
                <Body muted>{kind === 'remedy' ? 'Remedies' : 'Factors'}</Body>
                <View style={s.chips}>
                  {used(kind).map((o) => {
                    const on = filter?.kind === kind && filter.key === o.key;
                    return (
                      <Pressable key={o.key} style={[s.chip, on && s.chipOn]} onPress={() => setFilter(on ? null : { kind, key: o.key })}>
                        <Ionicons name={o.icon} size={16} color={on ? t.onAccent : t.text} />
                        <Text style={[s.chipText, on && s.chipTextOn]}>{o.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
            {!used('remedy').length && !used('factor').length && <Body muted>Add remedies and factors to your nights to filter by them.</Body>}
          </View>
        )}
        {filter && data.average !== null && <Text style={s.big}>{`Average ${Math.round(data.average)} over ${data.nights} night${data.nights === 1 ? '' : 's'}`}</Text>}
      </Card>
    </>
  );
}
