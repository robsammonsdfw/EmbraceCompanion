// This phone's own visitor id (launch readiness Phase 2). A website keeps it
// in the eh_vid cookie; the phone has no cookie, so it lives in shell_prefs.
// Sent with sign-in and with POST /track/app-open, so the main app knows this
// phone is one of the member's devices. Its own file so auth.ts can use it
// without a loop through api.ts.

import { getShellPref, setShellPref } from './storage';

const newId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Hermes without crypto.randomUUID: an id, not a secret, so Math.random will do.
  const h = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16));
  h[12] = '4';
  h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
};

/** This phone's visitor id. Made the first time it's asked for. Null if storage can't be read. */
export const visitorId = (): string | null => {
  try {
    const have = getShellPref('visitor_id');
    if (have && /^[0-9a-f-]{36}$/i.test(have)) return have;
    const id = newId();
    setShellPref('visitor_id', id);
    return id;
  } catch {
    return null;
  }
};
