// ============================================================================
// Factors (what was different that night) and remedies (what the member tried).
// ============================================================================
// The same keys and labels as the server (backend/services/snoringTracker.mjs,
// FACTORS and REMEDIES). The member's own ("Create new") are kept on the
// server and remembered here, so the grids work without signal.
// ============================================================================

import { useState } from 'react';

import { mainApi } from '@/shell/api';
import { getShellPref, setShellPref } from '@/shell/storage';
import type { IconName } from '@/shell/ui';

export type Option = { key: string; label: string; icon: IconName; featured?: boolean; custom?: boolean };
export type Kind = 'factor' | 'remedy';

export const FACTORS: Option[] = [
  { key: 'alcohol', label: 'Alcohol', icon: 'wine-outline' },
  { key: 'congestion', label: 'Blocked nose', icon: 'cloud-outline' },
  { key: 'back', label: 'Slept on my back', icon: 'bed-outline' },
  { key: 'side', label: 'Slept on my side', icon: 'swap-horizontal-outline' },
  { key: 'stomach', label: 'Slept on my stomach', icon: 'arrow-down-circle-outline' },
  { key: 'late_meal', label: 'Ate late', icon: 'restaurant-outline' },
  { key: 'sleep_aid', label: 'Sleeping pill', icon: 'medical-outline' },
  { key: 'exhausted', label: 'Exhausted', icon: 'battery-dead-outline' },
  { key: 'worked_out', label: 'Worked out', icon: 'barbell-outline' },
  { key: 'not_my_bed', label: 'Not my bed', icon: 'airplane-outline' },
  { key: 'sick', label: 'Sick', icon: 'thermometer-outline' },
  { key: 'allergies', label: 'Allergies', icon: 'flower-outline' },
  { key: 'smoking', label: 'Smoking', icon: 'flame-outline' },
  { key: 'caffeine', label: 'Caffeine', icon: 'cafe-outline' },
  { key: 'dehydrated', label: 'Dehydrated', icon: 'water-outline' },
  { key: 'stress', label: 'Stressed', icon: 'pulse-outline' },
  { key: 'weight_up', label: 'Gained weight', icon: 'trending-up-outline' },
  { key: 'other', label: 'Something else', icon: 'ellipsis-horizontal-circle-outline' },
];

export const REMEDIES: Option[] = [
  { key: 'zquiet', label: 'ZQuiet', icon: 'shield-checkmark-outline', featured: true },
  { key: 'mouthpiece', label: 'Other mouthpiece', icon: 'happy-outline' },
  { key: 'oral_appliance', label: 'Custom oral appliance', icon: 'construct-outline' },
  { key: 'cpap', label: 'CPAP', icon: 'fitness-outline' },
  { key: 'side_sleeping', label: 'Side sleeping', icon: 'swap-horizontal-outline' },
  { key: 'positional', label: 'Positional device', icon: 'body-outline' },
  { key: 'mouth_tape', label: 'Mouth tape', icon: 'bandage-outline' },
  { key: 'chin_strap', label: 'Chin strap', icon: 'ellipse-outline' },
  { key: 'tongue_retainer', label: 'Tongue retainer', icon: 'chatbubble-outline' },
  { key: 'nasal_strip', label: 'Nasal strip', icon: 'remove-outline' },
  { key: 'nasal_dilator', label: 'Nasal dilator', icon: 'git-compare-outline' },
  { key: 'nasal_spray', label: 'Nasal spray', icon: 'water-outline' },
  { key: 'throat_spray', label: 'Throat spray', icon: 'color-fill-outline' },
  { key: 'wedge_pillow', label: 'Wedge pillow', icon: 'triangle-outline' },
  { key: 'anti_snore_pillow', label: 'Anti-snore pillow', icon: 'cloud-outline' },
  { key: 'humidifier', label: 'Humidifier', icon: 'rainy-outline' },
  { key: 'air_purifier', label: 'Air purifier', icon: 'leaf-outline' },
  { key: 'no_alcohol', label: 'No alcohol before bed', icon: 'close-circle-outline' },
];

const PREF = 'snoring.customOptions';
type Saved = { factors: { key: string; label: string }[]; remedies: { key: string; label: string }[] };

const readSaved = (): Saved => {
  try { const v = JSON.parse(getShellPref(PREF) || '{}') as Partial<Saved>; return { factors: v.factors ?? [], remedies: v.remedies ?? [] }; }
  catch { return { factors: [], remedies: [] }; }
};
const withIcon = (xs: { key: string; label: string }[]): Option[] => xs.map((x) => ({ ...x, icon: 'star-outline', custom: true }));

/** Built-in plus the member's own, for one kind. */
export const optionsFrom = (saved: Saved, kind: Kind): Option[] =>
  kind === 'factor' ? [...FACTORS, ...withIcon(saved.factors)] : [...REMEDIES, ...withIcon(saved.remedies)];

/** Label for any key, the member's own included. */
export const labelFor = (saved: Saved, kind: Kind, key: string) => optionsFrom(saved, kind).find((o) => o.key === key)?.label ?? key.replace(/^c_/, '').replace(/_/g, ' ');

/** The member's own options, refreshed from the server when this is called. */
export const useCustomOptions = () => {
  const [saved, setSaved] = useState<Saved>(readSaved);
  const refresh = async () => {
    try {
      const r = await mainApi<{ factors: { key: string; label: string; custom?: boolean }[]; remedies: { key: string; label: string; custom?: boolean }[] }>('/sleep/snoring/options');
      const next: Saved = { factors: r.factors.filter((x) => x.custom).map(({ key, label }) => ({ key, label })), remedies: r.remedies.filter((x) => x.custom).map(({ key, label }) => ({ key, label })) };
      setShellPref(PREF, JSON.stringify(next));
      setSaved(next);
    } catch { /* offline: keep what we have */ }
  };
  const add = async (kind: Kind, label: string): Promise<string | null> => {
    const r = await mainApi<{ option: { key: string; label: string } }>('/sleep/snoring/options', { method: 'POST', body: { kind, label } });
    const next: Saved = kind === 'factor'
      ? { ...saved, factors: [...saved.factors.filter((x) => x.key !== r.option.key), r.option] }
      : { ...saved, remedies: [...saved.remedies.filter((x) => x.key !== r.option.key), r.option] };
    setShellPref(PREF, JSON.stringify(next));
    setSaved(next);
    return r.option.key;
  };
  return { saved, refresh, add };
};
