// ============================================================================
// Where members came from (launch readiness Phase 2, LAUNCH_PHASE2_SPEC.md in
// EmbraceMacro's claude/ folder)
//
//   visitorId()     (visitor.ts) this phone's own visitor id, the part a
//                   website's eh_vid cookie plays.
//   useAppOpen()    tells the main app the Companion was opened, signed in:
//                   POST /track/app-open once a day, and again whenever the
//                   app was opened from a link carrying a tracked parameter
//                   (?c= ?s= ?ref= ?utm_…), with those parameters.
//   shareLink()     a short link for one share (POST /share/token), for any
//                   share picture or clip, the run module's included. Null
//                   when it can't be made: share without it.
//
// NOTHING HERE MAY GET IN THE MEMBER'S WAY. Every failure is swallowed: no
// screen waits on these calls and none of them can show an error.
// ============================================================================

import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { mainApi } from './api';
import { getShellPref, setShellPref } from './storage';
import { visitorId } from './visitor';

const TEXT_PARAMS = ['c', 'ref', 's', 'invite', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const CLICK_IDS = ['gclid', 'fbclid', 'ttclid'];

type Params = Record<string, string | true>;

/** The tracked parameters on a link the app was opened from. Same rules as the websites' ehTrack. */
export const trackedParams = (url: string | null): Params => {
  const out: Params = {};
  if (!url) return out;
  try {
    const q = Linking.parse(url).queryParams ?? {};
    const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
    for (const k of TEXT_PARAMS) {
      const v = one(q[k]);
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 100);
    }
    for (const k of CLICK_IDS) if (one(q[k])) out[k] = true;
  } catch {
    // not a link we can read
  }
  return out;
};

const platform = (): 'ios' | 'android' => (Platform.OS === 'ios' ? 'ios' : 'android');

/** Today on this phone, YYYY-MM-DD. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const sendAppOpen = async (params: Params) => {
  try {
    await mainApi('/track/app-open', {
      method: 'POST',
      body: {
        platform: platform(),
        app_version: Constants.expoConfig?.version ?? null,
        visitor_id: visitorId(),
        ...(Object.keys(params).length ? { params } : {}),
      },
    });
    setShellPref('app_open_day', today());
  } catch {
    // Not recorded this time; the next open tries again.
  }
};

/**
 * Root layout, once: while someone is signed in, records the day's first
 * open (and each return to the app on a later day), plus every open from a
 * link that carries a tracked parameter.
 */
export const useAppOpen = (signedIn: boolean) => {
  const url = Linking.useLinkingURL();
  const sentFor = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!signedIn) return;
    const params = trackedParams(url);
    const fromLink = url !== null && Object.keys(params).length > 0 && !sentFor.current.has(url);
    let due = false;
    try { due = getShellPref('app_open_day') !== today(); } catch { due = true; }
    if (fromLink && url) sentFor.current.add(url);
    if (fromLink || due) void sendAppOpen(fromLink ? params : {});
  }, [signedIn, url]);

  useEffect(() => {
    if (!signedIn) return undefined;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      let due = false;
      try { due = getShellPref('app_open_day') !== today(); } catch { due = true; }
      if (due) void sendAppOpen({});
    });
    return () => sub.remove();
  }, [signedIn]);
};

export type ShareKind = 'istride_activity' | 'runcam' | 'challenge' | 'body_scan' | 'weekly_report' | 'meal' | 'progress';
export type ShareLink = { token: string; url: string; text: string; showBadge: boolean; showLink: boolean };

/**
 * A short link for one share: embracehealth.ai/?s=<token>, which credits this
 * member with anyone who signs up from it. Ask for it when the member shares
 * (not when a screen opens), then draw "Made with EmbraceHealthAI" when
 * showBadge is true and `text` when showLink is true. Null when it can't be
 * made: share the picture without the link.
 */
export const shareLink = async (kind: ShareKind): Promise<ShareLink | null> => {
  try {
    const r = await mainApi<{ token: string; url: string; show_badge: boolean; show_link: boolean }>('/share/token', {
      method: 'POST', body: { kind, platform: platform() },
    });
    if (!r?.token || !r.url) return null;
    return { token: r.token, url: r.url, text: r.url.replace(/^https?:\/\//, ''), showBadge: r.show_badge, showLink: r.show_link };
  } catch {
    return null;
  }
};
