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

const KEY = 'snoring.plan';
const DEFAULT: NightPlan = { delayMin: 15, stopAfterHours: null, clips: false, woreZquiet: null };

const readPlan = (): NightPlan => {
  try { return { ...DEFAULT, ...(JSON.parse(getShellPref(KEY) || '{}') as Partial<NightPlan>) }; } catch { return DEFAULT; }
};

/** Tonight's settings, remembered from last time (ZQuiet is asked fresh each night). */
export const usePlan = () => {
  const [plan, setPlan] = useState<NightPlan>(() => ({ ...readPlan(), woreZquiet: null }));
  const update = (patch: Partial<NightPlan>) => {
    setPlan((p) => {
      const next = { ...p, ...patch };
      const { woreZquiet: _w, ...keep } = next;
      void _w;
      setShellPref(KEY, JSON.stringify(keep));
      return next;
    });
  };
  return [plan, update] as const;
};

/** Once-only notes the member has read (the "not a medical test" note, ZQuiet's guidance). */
export const useSeen = (key: string) => {
  const [seen, setSeen] = useState(() => getShellPref(`snoring.seen.${key}`) === '1');
  const mark = () => { setShellPref(`snoring.seen.${key}`, '1'); setSeen(true); };
  return [seen, mark] as const;
};
