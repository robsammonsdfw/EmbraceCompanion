// Hooks for the Snoring Tracker screens: the recording state and the member's settings.

import { useState, useSyncExternalStore } from 'react';

import { getShellPref, setShellPref } from '@/shell/storage';

import { getVersion, stateAt, subscribe, type NightPlan } from './session';

/**
 * The recording state, redrawn on every change. Worked out from the change
 * count on purpose: React's compiler keeps answers worked out from values
 * that haven't changed (CLAUDE.md, "React's compiler").
 */
export const useSession = () => stateAt(useSyncExternalStore(subscribe, getVersion, getVersion));

const KEY = 'snoring.plan2';
// Recordings on by default (Rob, Dec 15 2026). Plans saved by 1.2.0 had clips: false as the default, so the
// saved value is read under a new key and the old one ignored.
const DEFAULT: NightPlan = { delayMin: 15, stopAfterHours: null, clips: true, sound: 'none', alarm: null, smartWake: true, bedtimeReminder: null, factors: [], remedies: [] };

const readPlan = (): NightPlan => {
  try { return { ...DEFAULT, ...(JSON.parse(getShellPref(KEY) || '{}') as Partial<NightPlan>) }; } catch { return DEFAULT; }
};

/**
 * Tonight's settings, remembered from last time. Remedies carry over (people use the
 * same one night after night); factors start empty each night. Shared by every
 * screen that shows them (Record, the pickers), so they're kept in a small store.
 */
let planNow: NightPlan | null = null;
let planVersion = 0;
const planListeners = new Set<() => void>();
const planSubscribe = (cb: () => void) => { planListeners.add(cb); return () => { planListeners.delete(cb); }; };
const planCount = () => planVersion;
const planAt = (_v: number): NightPlan => { if (!planNow) planNow = { ...readPlan(), factors: [] }; return planNow; };

export const updatePlan = (patch: Partial<NightPlan>) => {
  const next = { ...planAt(planVersion), ...patch };
  planNow = next;
  const { factors: _f, ...keep } = next;
  void _f;
  setShellPref(KEY, JSON.stringify(keep));
  planVersion += 1;
  planListeners.forEach((l) => l());
};

export const usePlan = () => [planAt(useSyncExternalStore(planSubscribe, planCount, planCount)), updatePlan] as const;

/** Once-only notes the member has read (the "not a medical test" note, ZQuiet's guidance). */
export const useSeen = (key: string) => {
  const [seen, setSeen] = useState(() => getShellPref(`snoring.seen.${key}`) === '1');
  const mark = () => { setShellPref(`snoring.seen.${key}`, '1'); setSeen(true); };
  return [seen, mark] as const;
};
