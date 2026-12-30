// ============================================================================
// Nights on this phone, and sending their numbers to the member's account.
// ============================================================================
// Each finished night is saved here first (SQLite), then its numbers go to
// POST /sleep/snoring/nights through the shell's upload queue, which keeps
// retrying until it's sent. Only numbers and the member's own answers are
// sent: never audio, never clips. Editing a night here sends it again; the
// server updates the same night (clientNightId).
//
// Nights already in the member's account (a new phone, a reinstall, another
// phone) are brought in when the tracker opens: bringInAccountNights. Their
// recordings aren't: sound never leaves the phone that made it. Each night
// belongs to the member who was signed in, and only that member sees it here.
// ============================================================================

import { useSyncExternalStore } from 'react';

import { mainApi } from '@/shell/api';
import { currentMember } from '@/shell/auth';
import { db } from '@/shell/storage';
import { enqueueUpload } from '@/shell/uploads';

import { deleteClipFile, deleteNightClips, pruneOldClips, type ClipInfo } from './clips';
import type { BreathSeries, NightReport } from './detector';

export type LocalNight = {
  clientNightId: string;
  report: NightReport;
  woreZquiet: boolean | null;
  partnerRating: number | null;
  /** What was different that night (options.ts FACTORS keys, or the member's own c_… keys). */
  factors: string[];
  /** What the member tried (options.ts REMEDIES keys). ZQuiet is 'zquiet'. */
  remedies: string[];
  note: string;
  clips: ClipInfo[];
  platform: 'ios' | 'android';
  utcOffsetMin: number;
  /** Bumped on every change, so each change is its own upload. */
  revision: number;
  /** The member it belongs to (their id). Nights saved before Dec 30 2026 get it once their member opens the tracker. */
  owner?: number;
  /** A copy brought in from the account (recorded on another phone, or before a reinstall). */
  fromAccount?: true;
};

let ready = false;
const table = () => {
  if (!ready) {
    db().execSync(`
      CREATE TABLE IF NOT EXISTS snore_nights (
        id TEXT PRIMARY KEY,
        ended_at INTEGER NOT NULL,
        body TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS snore_removed (id TEXT PRIMARY KEY);
    `);
    ready = true;
  }
  return db();
};

let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version += 1; listeners.forEach((l) => l()); };
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const changeCount = () => version;

/** Nights saved by version 1.2.0 have `tags` and only woreZquiet; read them as factors and remedies. */
const parse = (s: string): LocalNight | null => {
  try {
    const n = JSON.parse(s) as LocalNight & { tags?: string[] };
    return { ...n, factors: n.factors ?? n.tags ?? [], remedies: n.remedies ?? (n.woreZquiet === true ? ['zquiet'] : []) };
  } catch { return null; }
};

const KEEP_NIGHTS = 120;
/** Someone else's nights on a shared phone never show, count or upload as this member's. */
const isMine = (n: LocalNight) => { const me = currentMember()?.id; return n.owner === undefined || me === undefined || n.owner === me; };

export const listNights = (): LocalNight[] =>
  table().getAllSync<{ body: string }>('SELECT body FROM snore_nights ORDER BY ended_at DESC')
    .map((r) => parse(r.body)).filter((n): n is LocalNight => !!n && isMine(n)).slice(0, KEEP_NIGHTS);

export const getNight = (id: string): LocalNight | null => {
  const r = table().getFirstSync<{ body: string }>('SELECT body FROM snore_nights WHERE id = ?', id);
  return r ? parse(r.body) : null;
};

const nightsAt = (_changes: number) => listNights();
const nightAt = (id: string | null, _changes: number) => (id ? getNight(id) : null);

/** Every night on this phone, newest first; redrawn on every change (the change count is an input on purpose). */
export const useNights = (): LocalNight[] => nightsAt(useSyncExternalStore(subscribe, changeCount, changeCount));
export const useNight = (id: string | null): LocalNight | null => nightAt(id, useSyncExternalStore(subscribe, changeCount, changeCount));

/** What the server is sent: numbers and the member's own answers. Never clips. */
const bodyFor = (n: LocalNight) => ({
  clientNightId: n.clientNightId,
  ...n.report,
  woreZquiet: n.remedies.includes('zquiet') ? true : n.woreZquiet ?? undefined,
  partnerRating: n.partnerRating,
  factors: n.factors,
  remedies: n.remedies,
  periods: undefined,
  note: n.note || null,
  platform: n.platform,
  utcOffsetMin: n.utcOffsetMin,
});

const write = (n: LocalNight) => {
  table().runSync('INSERT OR REPLACE INTO snore_nights (id, ended_at, body) VALUES (?, ?, ?)', n.clientNightId, Date.parse(n.report.endedAt), JSON.stringify(n));
  enqueueUpload({ key: `snore:${n.clientNightId}:${n.revision}`, api: 'main', path: '/sleep/snoring/nights', method: 'POST', body: bodyFor(n) });
  emit();
};

export const saveFinishedNight = (o: { clientNightId: string; report: NightReport; factors: string[]; remedies: string[]; clips: ClipInfo[]; platform: 'ios' | 'android'; utcOffsetMin: number }): LocalNight => {
  const n: LocalNight = { ...o, woreZquiet: o.remedies.includes('zquiet') ? true : null, partnerRating: null, note: '', revision: 1, owner: currentMember()?.id };
  write(n);
  return n;
};

/** The member's own answers about a night. */
export const updateNight = (id: string, patch: Partial<Pick<LocalNight, 'partnerRating' | 'factors' | 'remedies' | 'note'>>) => {
  const n = getNight(id);
  if (!n) return;
  const remedies = patch.remedies ?? n.remedies;
  write({ ...n, ...patch, woreZquiet: remedies.includes('zquiet') ? true : patch.remedies ? false : n.woreZquiet, revision: n.revision + 1 });
};

export const removeClip = (id: string, file: string) => {
  const n = getNight(id);
  if (!n) return;
  deleteClipFile(file);
  table().runSync('UPDATE snore_nights SET body = ? WHERE id = ?', JSON.stringify({ ...n, clips: n.clips.filter((c) => c.file !== file) }), id);
  emit();
};

/** Deletes a night from this phone (and its clips). Deleting it from the account is in the main app. */
export const deleteLocalNight = (id: string) => {
  deleteNightClips(id);
  table().runSync('DELETE FROM snore_nights WHERE id = ?', id);
  // Still in the account, so remember not to bring it back.
  table().runSync('INSERT OR IGNORE INTO snore_removed (id) VALUES (?)', id);
  emit();
};

/** Clips older than seven days are removed from their nights. */
export const pruneClips = () => {
  const gone = new Set(pruneOldClips());
  if (!gone.size) return;
  for (const n of listNights()) {
    if (gone.has(n.clientNightId) && n.clips.length) {
      table().runSync('UPDATE snore_nights SET body = ? WHERE id = ?', JSON.stringify({ ...n, clips: [] }), n.clientNightId);
    }
  }
  emit();
};

/** Average snoring % of the nights before this one (up to 7), for "compared with your recent nights". */
export const recentAverage = (nights: LocalNight[], beforeId: string): number | null => {
  const i = nights.findIndex((n) => n.clientNightId === beforeId);
  const prior = nights.slice(i + 1, i + 8).map((n) => n.report.snorePct);
  return prior.length ? Math.round((prior.reduce((a, b) => a + b, 0) / prior.length) * 10) / 10 : null;
};

// ---- Nights from the member's account ---------------------------------------------

/** A night as GET /sleep/snoring/nights sends it (EmbraceMacro snoringTracker.mjs, `shape`). */
type AccountNight = {
  clientNightId: string; startedAt: string; endedAt: string; monitoredMin: number; gapMin: number; snoreMin: number; snorePct: number;
  eventCount: number; longestEventSec: number; avgIntensityDb: number | null; peakIntensityDb: number | null;
  intensityBands: NightReport['intensityBands']; hourly: NightReport['hourly']; noiseMin: number;
  woreZquiet: boolean | null; partnerRating: number | null; factors: string[]; remedies: string[]; note: string | null;
  timeline: { band: number[]; db: number[] } | null;
  breathing: { rateBrpm: number | null; steadyPct: number | null; disturbancesPerHour: number | null; series: BreathSeries | null } | null;
  detectorVersion: string; platform: 'ios' | 'android' | null;
};

const fromAccount = (n: AccountNight, owner: number): LocalNight => ({
  clientNightId: n.clientNightId,
  report: {
    detectorVersion: n.detectorVersion, startedAt: n.startedAt, endedAt: n.endedAt, monitoredMin: n.monitoredMin, gapMin: n.gapMin,
    snoreMin: n.snoreMin, snorePct: n.snorePct, eventCount: n.eventCount, periodCount: 0, longestEventSec: n.longestEventSec,
    avgIntensityDb: n.avgIntensityDb, peakIntensityDb: n.peakIntensityDb, intensityBands: n.intensityBands, hourly: n.hourly ?? [], noiseMin: n.noiseMin,
    timeline: { band: n.timeline?.band ?? [], db: n.timeline?.db ?? [] },
    breathing: {
      rateBrpm: n.breathing?.rateBrpm ?? null, steadyPct: n.breathing?.steadyPct ?? null,
      interruptions: Math.round(((n.breathing?.disturbancesPerHour ?? 0) * n.monitoredMin) / 60),
      ...(n.breathing?.series ? { series: n.breathing.series } : {}),
    },
    periods: [],
  },
  woreZquiet: n.woreZquiet, partnerRating: n.partnerRating, factors: n.factors ?? [],
  remedies: n.woreZquiet === true && !(n.remedies ?? []).includes('zquiet') ? ['zquiet', ...(n.remedies ?? [])] : n.remedies ?? [],
  note: n.note ?? '', clips: [], platform: n.platform ?? 'ios', utcOffsetMin: -new Date(n.endedAt).getTimezoneOffset(), revision: 1, owner, fromAccount: true,
});

/**
 * Called when the tracker opens. Adds the nights in the account that this phone doesn't have; a night
 * already here is never changed, and nothing is uploaded. A copy whose night was deleted from the account goes. No signal: the phone's own nights still show.
 */
export const bringInAccountNights = async () => {
  const me = currentMember()?.id;
  if (me === undefined) return;
  const put = (n: LocalNight) => table().runSync('INSERT OR REPLACE INTO snore_nights (id, ended_at, body) VALUES (?, ?, ?)', n.clientNightId, Date.parse(n.report.endedAt), JSON.stringify(n));
  const { nights, limitedTo } = await mainApi<{ nights: AccountNight[]; limitedTo: number | null }>('/sleep/snoring/nights');
  if (currentMember()?.id !== me) return;
  const inAccount = new Set(nights.map((n) => n.clientNightId));
  const local = table().getAllSync<{ body: string }>('SELECT body FROM snore_nights').map((r) => parse(r.body)).filter((n): n is LocalNight => !!n);
  // Nights from before they carried an owner: this member's when their account has them.
  const claim = local.filter((n) => n.owner === undefined && inAccount.has(n.clientNightId));
  const here = new Set([...local.map((n) => n.clientNightId), ...table().getAllSync<{ id: string }>('SELECT id FROM snore_removed').map((r) => r.id)]);
  const add = nights.slice(0, KEEP_NIGHTS).filter((n) => !here.has(n.clientNightId));
  // Only when the account sent its whole history: a shorter list doesn't mean the rest is gone.
  const gone = limitedTo == null ? local.filter((n) => n.fromAccount && n.owner === me && !inAccount.has(n.clientNightId)) : [];
  if (!add.length && !claim.length && !gone.length) return;
  table().withTransactionSync(() => {
    for (const n of claim) put({ ...n, owner: me });
    for (const n of add) put(fromAccount(n, me));
    for (const n of gone) table().runSync('DELETE FROM snore_nights WHERE id = ?', n.clientNightId);
  });
  emit();
};
