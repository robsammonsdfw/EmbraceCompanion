// ============================================================================
// The member's gear for an activity about to start: the shoes or bikes that
// fit it, a ride's cycling shoes, the kits, and which of each iStride would
// pick itself. One call to iStride (GET /gear/for-activity); the rules for
// what fits and what is the default (the kind of event's, else the sport's)
// stay on the server, so the Companion and the website can't disagree.
// ============================================================================

import { istride } from '@/shell/api';

import type { RunMode } from './calc/types';

export interface GearOption { id: number; name: string }

export interface ActivityGear {
  slot: 'shoe' | 'bike';
  /** The kind of race on the member's Schedule today ('5k'), or null. */
  event: string | null;
  event_label: string | null;
  gear: GearOption[];
  ride_shoes: GearOption[];
  kits: GearOption[];
  defaults: { gear_id: number | null; ride_shoe_id: number | null; kit_id: number | null };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Null when it can't be had: no signal, or an iStride that doesn't have this
 * yet. The start screen then shows the gear as words, as before, and the
 * activity is saved with the defaults.
 */
export const fetchActivityGear = async (mode: RunMode): Promise<ActivityGear | null> => {
  try {
    const g = await istride<ActivityGear>(`/gear/for-activity?mode=${encodeURIComponent(mode)}&today=${today()}`);
    if (!g || !Array.isArray(g.gear) || !g.defaults) return null;
    return { ...g, ride_shoes: g.ride_shoes ?? [], kits: g.kits ?? [] };
  } catch {
    return null;
  }
};
