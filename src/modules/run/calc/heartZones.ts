// Copied from iStride (TempoRun services/heartZones.ts, harmonization Phase 2). Keep it identical to that file:
// change it there first. The bounds come from the eco layer (eco.heart_zones), never worked out here.

/**
 * Heart-rate zones. The bounds are worked out in one place for every
 * ecosystem app, the eco layer (eco.heart_zones): heart-rate reserve when
 * resting heart rate is known, otherwise % of maximum heart rate, or the
 * member's own choice. Max HR is the member's own, else 208 − 0.7 × age from
 * the health questionnaire. This file only names the zones and reads a bpm
 * against bounds it is given; it has no formula of its own.
 */

export interface ZoneInfo { zone: number; name: string; short: string; color: string }

export const ZONES: ZoneInfo[] = [
  { zone: 1, name: 'Warm-up',   short: 'Easy',      color: '#60a5fa' },
  { zone: 2, name: 'Fat burn',  short: 'Endurance', color: '#22c55e' },
  { zone: 3, name: 'Aerobic',   short: 'Cardio',    color: '#eab308' },
  { zone: 4, name: 'Threshold', short: 'Hard',      color: '#f97316' },
  { zone: 5, name: 'Maximum',   short: 'Max',       color: '#ef4444' },
];

/** Six whole bpm: the lower edge of zones 1–5, then the maximum. */
export type ZoneBounds = number[];

/** A member's zones, as the server gives them (GET /settings → zones). */
export interface HeartZones {
  method: 'reserve' | 'max_pct';
  methodSetting: 'auto' | 'reserve' | 'max_pct';
  maxHr: number | null;
  maxFrom: 'member' | 'age' | null;
  restingHr: number | null;
  restingFrom: 'member' | 'watch' | null;
  bounds: ZoneBounds | null;
}

export const validBounds = (b: unknown): b is ZoneBounds =>
  Array.isArray(b) && b.length === 6 && b.every((x) => typeof x === 'number' && x > 0);

/** 0 = below zone 1 (resting), 1–5 = zones. */
export const zoneOf = (bpm: number, bounds: ZoneBounds): number => {
  for (let z = 5; z >= 1; z--) if (bpm >= bounds[z - 1]) return z;
  return 0;
};

/** Whole-bpm range of a zone, e.g. zone 2 → [114, 132]; zone 5 runs to the max. */
export const zoneRange = (zone: number, bounds: ZoneBounds): [number, number] =>
  [bounds[zone - 1], zone === 5 ? bounds[5] : bounds[zone] - 1];

/** How the zones were worked out, in a few words. */
export const zoneBasis = (z: HeartZones | null): string | null => {
  if (!z?.bounds) return null;
  const max = z.maxFrom === 'member' ? `your max of ${z.maxHr}` : `a max of ${z.maxHr} from your age`;
  return z.method === 'reserve'
    ? `Heart-rate reserve: ${max} and ${z.restingFrom === 'member' ? 'your' : 'your watch’s'} resting ${z.restingHr}`
    : `% of max heart rate: ${max}`;
};

/** Seconds spent below zone 1 and in zones 1–5, indexed 0–5. */
export type ZoneSeconds = [number, number, number, number, number, number];
export const emptyZoneSeconds = (): ZoneSeconds => [0, 0, 0, 0, 0, 0];
