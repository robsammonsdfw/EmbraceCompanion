// ============================================================================
// Small charts for the Snoring Tracker, drawn with plain Views (no chart
// library: that would need a new build). Colours come from the theme.
//   DotChart   a value across the night (breathing rate, heart rate, oxygen)
//   BandStrip  one colour per minute (the breathing band)
//   HourBars   a count per hour (disturbances)
//   ScaleBar   where a value sits on a scale (snores an hour)
//   RankBars   factors and remedies ranked by how they went with snoring
// ============================================================================

import { StyleSheet, Text, View } from 'react-native';

import { font, themed, useTheme } from '@/shell/theme';

const useStyles = themed((t) => StyleSheet.create({
  plot: { height: 120, position: 'relative', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line },
  gridLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: t.line },
  gridText: { position: 'absolute', left: 0, fontSize: 10, color: t.faint, fontVariant: ['tabular-nums'] },
  dot: { position: 'absolute', width: 6, height: 6, borderRadius: 3, marginLeft: -3, marginTop: -3 },
  axis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  axisText: { fontSize: 11, color: t.dim, fontVariant: ['tabular-nums'] },
  strip: { flexDirection: 'row', height: 22, borderRadius: 6, overflow: 'hidden', backgroundColor: t.sunken },
  bars: { height: 100, flexDirection: 'row', alignItems: 'flex-end', gap: 6, position: 'relative' },
  bar: { flex: 1, borderTopLeftRadius: 4, borderTopRightRadius: 4, minHeight: 2 },
  barLabel: { flex: 1, textAlign: 'center', fontSize: 11, color: t.dim, fontVariant: ['tabular-nums'] },
  scaleTrack: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden' },
  scaleMarker: { position: 'absolute', top: -5, width: 18, height: 18, borderRadius: 9, marginLeft: -9, borderWidth: 3, borderColor: t.card },
  scaleRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  scaleWord: { fontSize: 11, fontWeight: '700', color: t.dim },
  rankRow: { gap: 4 },
  rankHead: { flexDirection: 'row', justifyContent: 'space-between' },
  rankLabel: { fontSize: 15, color: t.text, fontWeight: '600', flex: 1 },
  rankPct: { fontFamily: font.display, fontSize: 20 },
  rankTrack: { height: 10, borderRadius: 5, backgroundColor: t.sunken },
  rankFill: { height: 10, borderRadius: 5 },
  rankSub: { fontSize: 11, color: t.dim },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendSwatch: { width: 10, height: 10, borderRadius: 3 },
  legendText: { fontSize: 13, color: t.text },
}));

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** Start, middle and end times under a chart of the night. */
export function NightAxis({ startedAt, minutes }: { startedAt: string; minutes: number }) {
  const s = useStyles();
  const start = Date.parse(startedAt);
  return (
    <View style={s.axis}>
      <Text style={s.axisText}>{clock(start)}</Text>
      <Text style={s.axisText}>{clock(start + (minutes / 2) * 60_000)}</Text>
      <Text style={s.axisText}>{clock(start + minutes * 60_000)}</Text>
    </View>
  );
}

/**
 * Points across the night. `points` are { minute, value } (minute from the start);
 * the band from `low` to `high` is shaded as the usual range.
 */
export function DotChart({ points, minutes, color, min, max, low, high, label }: {
  points: { minute: number; value: number }[]; minutes: number; color: string; min: number; max: number; low?: number; high?: number; label: string;
}) {
  const s = useStyles();
  const t = useTheme();
  const y = (v: number) => `${100 - ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * 100}%` as const;
  const ticks = [max, Math.round((min + max) / 2), min];
  return (
    <View style={s.plot} accessible accessibilityLabel={`${label}: ${points.map((p) => p.value).join(', ')}`}>
      {low !== undefined && high !== undefined && (
        <View style={{ position: 'absolute', left: 0, right: 0, top: y(high), bottom: `${((Math.max(min, low) - min) / (max - min)) * 100}%`, backgroundColor: t.accentSoft }} />
      )}
      {ticks.map((v) => (
        <View key={v} style={[s.gridLine, { top: y(v) }]}><Text style={[s.gridText, { top: -12 }]}>{v}</Text></View>
      ))}
      {points.map((p, i) => (
        <View key={i} style={[s.dot, { left: `${Math.min(100, (p.minute / Math.max(1, minutes)) * 100)}%`, top: y(p.value), backgroundColor: color }]} />
      ))}
    </View>
  );
}

/** One colour per minute across the night. colors[code]; code -1 is left empty. */
export function BandStrip({ codes, colors, label }: { codes: number[]; colors: Record<number, string>; label: string }) {
  const s = useStyles();
  return (
    <View style={s.strip} accessible accessibilityLabel={label}>
      {codes.map((c, i) => <View key={i} style={{ flex: 1, backgroundColor: c < 0 ? 'transparent' : colors[c] }} />)}
    </View>
  );
}

/** A count for each hour of the night, with optional guide lines (e.g. 5 and 15 an hour). */
export function HourBars({ values, startedAt, color, guides = [], label }: { values: number[]; startedAt: string; color: string; guides?: number[]; label: string }) {
  const s = useStyles();
  const t = useTheme();
  const top = Math.max(1, ...values, ...guides);
  const start = Date.parse(startedAt);
  return (
    <View accessible accessibilityLabel={`${label}: ${values.join(', ')}`}>
      <View style={s.bars}>
        {guides.map((g) => <View key={g} style={[s.gridLine, { bottom: `${(g / top) * 100}%`, backgroundColor: t.faint }]} />)}
        {values.map((v, i) => <View key={i} style={[s.bar, { height: `${(v / top) * 100}%`, backgroundColor: color }]} />)}
      </View>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
        {values.map((_, i) => <Text key={i} style={s.barLabel}>{new Date(start + i * 3600_000).toLocaleTimeString(undefined, { hour: 'numeric' }).replace(/\s?[AP]M/i, '')}</Text>)}
      </View>
    </View>
  );
}

/** Where a value sits on a scale: stops are the boundaries (e.g. 15, 60, 150), words name each part. */
export function ScaleBar({ value, stops, words, colors, max }: { value: number; stops: number[]; words: string[]; colors: string[]; max: number }) {
  const s = useStyles();
  const t = useTheme();
  const edges = [0, ...stops, max];
  const pos = Math.min(100, (Math.min(value, max) / max) * 100);
  const part = edges.findIndex((e, i) => i > 0 && value < e) - 1;
  const which = part < 0 ? words.length - 1 : part;
  return (
    <View accessible accessibilityLabel={`${value}: ${words[which]}`}>
      <View style={{ position: 'relative' }}>
        <View style={s.scaleTrack}>
          {words.map((w, i) => <View key={w} style={{ width: `${((edges[i + 1] - edges[i]) / max) * 100}%`, backgroundColor: colors[i] }} />)}
        </View>
        <View style={[s.scaleMarker, { left: `${pos}%`, backgroundColor: colors[which] ?? t.accent }]} />
      </View>
      <View style={s.scaleRow}>{words.map((w, i) => <Text key={w} style={[s.scaleWord, i === which && { color: t.text }]}>{w}</Text>)}</View>
    </View>
  );
}

/** Ranked bars: negative pct = less snoring (green), positive = more (orange). */
export function RankBars({ items }: { items: { key: string; label: string; pct: number; sub: string }[] }) {
  const s = useStyles();
  const t = useTheme();
  const top = Math.max(1, ...items.map((x) => Math.abs(x.pct)));
  return (
    <View style={{ gap: 14 }}>
      {items.map((x) => {
        const less = x.pct < 0;
        const c = less ? t.green : t.orange;
        return (
          <View key={x.key} style={s.rankRow}>
            <View style={s.rankHead}><Text style={s.rankLabel}>{x.label}</Text><Text style={[s.rankPct, { color: c }]}>{less ? '' : '+'}{x.pct}%</Text></View>
            <View style={s.rankTrack}><View style={[s.rankFill, { width: `${Math.max(6, (Math.abs(x.pct) / top) * 100)}%`, backgroundColor: c }]} /></View>
            <Text style={s.rankSub}>{x.sub}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** A row of colour swatches with names. */
export function Legend({ items }: { items: [string, string][] }) {
  const s = useStyles();
  return (
    <View style={s.legend}>
      {items.map(([name, color]) => (
        <View key={name} style={s.legendItem}><View style={[s.legendSwatch, { backgroundColor: color }]} /><Text style={s.legendText}>{name}</Text></View>
      ))}
    </View>
  );
}
