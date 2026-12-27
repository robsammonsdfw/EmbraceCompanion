// ============================================================================
// Trends and Insights from the nights on this phone. Pure (no phone code).
// The same rules as the server (snoringTracker.mjs trendBuckets and insights),
// so the phone and the web page agree, and both work without signal.
// ============================================================================

import { snoreIndex } from './detector';
import { FACTORS, REMEDIES } from './options';
import type { LocalNight } from './nights';

export type By = 'day' | 'week' | 'month';
export type Bucket = { key: string; label: string; nights: number; index: number | null; parts: { light: number; loud: number; very_loud: number } };

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
const median = (xs: number[]) => { if (!xs.length) return null; const a = [...xs].sort((p, q) => p - q); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

export const indexOf = (n: LocalNight) => snoreIndex(n.report.intensityBands, n.report.monitoredMin);

/** Snores an hour, and SnoreLab's scale (the same as the server's snoresPerHourLevel). */
export const snoresPerHour = (n: LocalNight) => (n.report.monitoredMin >= 60 ? Math.round((n.report.eventCount / (n.report.monitoredMin / 60)) * 10) / 10 : null);
export const SNORE_RATE_STOPS = [15, 60, 150];
export const SNORE_RATE_WORDS = ['Minimal', 'Light', 'Moderate', 'Heavy'];
/** The morning the night ended, in the phone's own time. */
export const dayOf = (n: LocalNight) => { const d = new Date(n.report.endedAt); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const weekOf = (day: string) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const keyOf = (by: By, day: string) => (by === 'month' ? `${day.slice(0, 7)}-01` : by === 'week' ? weekOf(day) : day);
const labelOf = (by: By, key: string) => {
  const d = new Date(`${key}T12:00:00`);
  if (by === 'month') return d.toLocaleDateString(undefined, { month: 'short' });
  if (by === 'week') return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return d.toLocaleDateString(undefined, { weekday: 'narrow', day: 'numeric' });
};

export const matches = (n: LocalNight, filter: { kind: 'factor' | 'remedy'; key: string } | null) =>
  !filter || (filter.kind === 'factor' ? n.factors.includes(filter.key) : n.remedies.includes(filter.key));

/** nights newest first. */
export const buckets = (nights: LocalNight[], by: By, filter: { kind: 'factor' | 'remedy'; key: string } | null, max = by === 'day' ? 14 : 12) => {
  const pick = nights.filter((n) => matches(n, filter));
  const groups = new Map<string, LocalNight[]>();
  for (const n of pick) { const k = keyOf(by, dayOf(n)); groups.set(k, [...(groups.get(k) ?? []), n]); }
  const keys = [...groups.keys()].sort().slice(-max);
  const part = (xs: LocalNight[], band: 'light' | 'loud' | 'very_loud', w: number) =>
    avg(xs.map((n) => (n.report.monitoredMin > 0 ? (n.report.intensityBands[band] * w * 100) / n.report.monitoredMin : 0))) ?? 0;
  const out: Bucket[] = keys.map((k) => {
    const xs = groups.get(k) ?? [];
    return { key: k, label: labelOf(by, k), nights: xs.length, index: avg(xs.map(indexOf)),
      parts: { light: part(xs, 'light', 1), loud: part(xs, 'loud', 2), very_loud: part(xs, 'very_loud', 3) } };
  });
  const last = out[out.length - 1], prev = out[out.length - 2];
  return { buckets: out, average: avg(pick.map(indexOf)), nights: pick.length,
    change: last?.index != null && prev?.index != null ? Math.round((last.index - prev.index) * 10) / 10 : null };
};

export type Insight = {
  kind: 'start' | 'trend' | 'factor' | 'remedy'; text: string; diff?: number;
  /** Factors and remedies: the label, and the change in Snore Index in % (negative = less snoring), as on the server. */
  key?: string; label?: string; pct?: number | null; nightsWith?: number; nightsWithout?: number;
};

/** Plain sentences about the member's own nights. */
export const insights = (nights: LocalNight[], labels: (kind: 'factor' | 'remedy', key: string) => string): Insight[] => {
  const usable = nights.filter((n) => n.report.monitoredMin >= 120);
  if (usable.length < 3) return [{ kind: 'start', text: 'Record a few nights and add what was different (factors) and what you tried (remedies). We’ll show what changes your snoring.' }];
  const out: Insight[] = [];
  const compare = (kind: 'factor' | 'remedy', key: string) => {
    const has = (n: LocalNight) => (kind === 'factor' ? n.factors : n.remedies).includes(key);
    const yes = usable.filter(has), no = usable.filter((n) => !has(n));
    if (yes.length < 2 || no.length < 2) return;
    const a = median(yes.map(indexOf)), b = median(no.map(indexOf));
    if (a === null || b === null || Math.abs(a - b) < 3) return;
    const pct = b > 0 ? Math.round((Math.abs(a - b) / b) * 100) : null;
    out.push({ kind, diff: a - b, key, label: labels(kind, key), pct: pct !== null && pct < 500 ? (a > b ? pct : -pct) : null,
      nightsWith: yes.length, nightsWithout: no.length, text: `On nights with ${labels(kind, key).toLowerCase()} your Snore Index was ${a > b ? 'higher' : 'lower'}${pct !== null && pct < 500 ? ` by about ${pct}%` : ''} (${Math.round(a)} vs ${Math.round(b)}).` });
  };
  const keysUsed = (kind: 'factor' | 'remedy') => [...new Set(usable.flatMap((n) => (kind === 'factor' ? n.factors : n.remedies)))];
  for (const k of keysUsed('factor')) compare('factor', k);
  for (const k of keysUsed('remedy')) compare('remedy', k);
  out.sort((x, y) => Math.abs(y.diff ?? 0) - Math.abs(x.diff ?? 0));
  const recent = usable.slice(0, 7).map(indexOf), older = usable.slice(7, 14).map(indexOf);
  if (recent.length >= 3 && older.length >= 3) {
    const a = avg(recent) ?? 0, b = avg(older) ?? 0;
    if (Math.abs(a - b) >= 3) out.unshift({ kind: 'trend', text: `Your last week averaged ${Math.round(a)}, ${a < b ? 'down' : 'up'} from ${Math.round(b)} the week before.` });
  }
  const loudHour = new Map<number, number>();
  for (const n of usable) for (const h of n.report.hourly) loudHour.set(new Date(h.hour).getHours(), (loudHour.get(new Date(h.hour).getHours()) ?? 0) + h.snoreMin);
  const top = [...loudHour.entries()].sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] > 10) {
    const d = new Date(); d.setHours(top[0], 0, 0, 0);
    out.push({ kind: 'trend', text: `You snore most around ${d.toLocaleTimeString(undefined, { hour: 'numeric' })}. That’s often when people roll onto their back or sleep most deeply.` });
  }
  if (!out.length) out.push({ kind: 'start', text: 'No clear pattern yet. Keep adding factors and remedies; a pattern usually shows after a couple of weeks.' });
  return out.slice(0, 8);
};

/** Built-in labels, for callers without the member's own list. */
export const builtInLabel = (kind: 'factor' | 'remedy', key: string) =>
  (kind === 'factor' ? FACTORS : REMEDIES).find((o) => o.key === key)?.label ?? key.replace(/^c_/, '').replace(/_/g, ' ');
