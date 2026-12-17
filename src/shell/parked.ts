// Road Life parked mode (D10, EmbraceMacro docs/NEIGHBORHOOD_NC6.md): pure stillness check, no phone code.
// The member first says they're parked in a safe place; then the phone must see no movement for 5 minutes before
// the Companion tells the server "parked". Movement after that ends it. GPS speed alone is never used.

export const STILL_MINUTES = 5;
/** Acceleration change (in g) between samples that counts as movement. A truck idling is well under this. */
export const MOVE_G = 0.08;
/** How many moving samples in a row (at 5 a second) count as the vehicle moving, not a bump or a door. */
export const MOVE_RUN = 10;

export type Sample = { x: number; y: number; z: number };
export type Stillness = { last: Sample | null; stillSince: number | null; movingRun: number; moving: boolean };

export const startStillness = (now: number): Stillness => ({ last: null, stillSince: now, movingRun: 0, moving: false });

/** Feed one accelerometer sample; returns the new state. */
export const step = (s: Stillness, a: Sample, now: number): Stillness => {
  if (!s.last) return { ...s, last: a };
  const d = Math.hypot(a.x - s.last.x, a.y - s.last.y, a.z - s.last.z);
  if (d < MOVE_G) return { last: a, stillSince: s.stillSince ?? now, movingRun: 0, moving: false };
  const run = s.movingRun + 1;
  const moving = run >= MOVE_RUN;
  return { last: a, stillSince: moving ? null : s.stillSince, movingRun: run, moving };
};

/** Whole minutes without movement so far. */
export const stillMinutes = (s: Stillness, now: number): number => (s.stillSince == null ? 0 : Math.floor((now - s.stillSince) / 60_000));
