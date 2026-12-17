// ============================================================================
// Phone health readings (U8, EmbraceMacro claude/AMIT_DEC16_PLAN.md TK-10;
// docs/U8_TRACKERS_AND_DEVICES.md).
//
// The member turns it on in Settings › Health data. Only then does the phone ask
// (Apple Health on iPhone, Health Connect on Android). After that, each time the
// app opens (at most every 6 hours) and when the member taps "Sync now", the
// Companion reads what's new since the last sync and sends it to the main app
// with POST /trackers/device-readings. They're saved in Symptoms & Trackers as
// "device reported", with the app they came from.
//
// - Read only: blood pressure, glucose, blood oxygen and heart rate. Nothing is
//   ever written to Apple Health or Health Connect.
// - Continuous glucose (CGM) readings are marked cgm:true and the server skips
//   them: CGM comes only through an approved partner.
// - Heart rate: a watch records one every few minutes, so only the last reading
//   of each hour is sent.
// - The first sync reaches back 30 days.
//
// THE BUILD. Both libraries are native (react-native-health on iPhone,
// react-native-health-connect on Android), so this only works in a build made
// after they were added (version 1.3.0). In an older build the native part is
// missing: this file then does nothing and says "not available".
// ============================================================================

import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';

import { mainApi } from './api';
import { getShellPref, setShellPref } from './storage';

export type Kind = 'bp' | 'glucose' | 'spo2' | 'heart_rate';
export type Reading = {
  kind: Kind;
  at: string;
  id: string;
  from?: string;
  systolic?: number;
  diastolic?: number;
  value?: number;
  unit?: 'mg/dL' | 'mmol/L';
  cgm?: boolean;
};
export type SyncResult = { saved: number; duplicate: number; skipped: { cgm: number; not_live: number; invalid: number; unknown: number } };
export type ServerStatus = { on: boolean; syncs: { platform: string; last_sync_at: string; last_saved: number }[]; note: string };

const FIRST_DAYS = 30;
const AUTO_EVERY_MS = 6 * 60 * 60 * 1000;
const BATCH = 500;

/** Apps whose glucose readings are continuous (CGM). iPhone gives the app's bundle id, Android its package name. */
const CGM_SOURCES = [/dexcom/i, /libre/i, /abbott/i, /medtronic/i, /senseonics/i, /eversense/i, /guardian/i, /nightscout/i, /xdrip/i, /juggluco/i];
export const isCgmSource = (source: string | undefined | null): boolean => !!source && CGM_SOURCES.some((r) => r.test(source));

/** One reading per hour (the last one in it). Pure, for heart rate. */
export const lastPerHour = (list: Reading[]): Reading[] => {
  const byHour = new Map<string, Reading>();
  for (const r of list) {
    const hour = r.at.slice(0, 13);
    const had = byHour.get(hour);
    if (!had || had.at < r.at) byHour.set(hour, r);
  }
  return [...byHour.values()].sort((a, b) => (a.at < b.at ? -1 : 1));
};

// ---------------------------------------------------------------------------
// iPhone: Apple Health (react-native-health)
// ---------------------------------------------------------------------------
type HK = typeof import('react-native-health').default;
type HKSample = { id?: string; startDate: string; endDate: string; value?: number; sourceName?: string; sourceId?: string; bloodPressureSystolicValue?: number; bloodPressureDiastolicValue?: number };
let hk: HK | null | undefined;
const appleHealth = (): HK | null => {
  if (hk !== undefined) return hk;
  try {
    // The package sets module.exports itself (no default export at run time), whatever its types say.
    const m = Platform.OS === 'ios' && NativeModules.AppleHealthKit ? (require('react-native-health') as HK & { default?: HK }) : null;
    hk = m ? m.default ?? m : null;
  } catch {
    hk = null;
  }
  return hk;
};

const hkCall = (fn: (opts: object, cb: (err: string | null, res: HKSample[]) => void) => void, opts: object) =>
  new Promise<HKSample[]>((resolve) => fn(opts, (err, res) => resolve(err ? [] : res ?? [])));

const iosAsk = (H: HK) => {
  const P = H.Constants.Permissions;
  return new Promise<boolean>((resolve) =>
    H.initHealthKit(
      { permissions: { read: [P.BloodPressureSystolic, P.BloodPressureDiastolic, P.BloodGlucose, P.OxygenSaturation, P.HeartRate], write: [] } },
      (err) => resolve(!err),
    ),
  );
};

const iosRead = async (H: HK, since: Date, until: Date): Promise<Reading[]> => {
  const opts = { startDate: since.toISOString(), endDate: until.toISOString(), ascending: true, limit: 10000 };
  const from = (s: HKSample) => s.sourceName || 'Apple Health';
  const [bp, glucose, spo2, hr] = await Promise.all([
    hkCall(H.getBloodPressureSamples as never, opts),
    hkCall(H.getBloodGlucoseSamples as never, { ...opts, unit: 'mgPerdL' }),
    hkCall(H.getOxygenSaturationSamples as never, opts),
    hkCall(H.getHeartRateSamples as never, opts),
  ]);
  const out: Reading[] = [];
  for (const s of bp) {
    if (s.id && s.bloodPressureSystolicValue && s.bloodPressureDiastolicValue) {
      out.push({ kind: 'bp', at: s.startDate, id: s.id, from: from(s), systolic: s.bloodPressureSystolicValue, diastolic: s.bloodPressureDiastolicValue });
    }
  }
  for (const s of glucose) {
    if (s.id && s.value) out.push({ kind: 'glucose', at: s.startDate, id: s.id, from: from(s), value: s.value, unit: 'mg/dL', cgm: isCgmSource(s.sourceId) || isCgmSource(s.sourceName) });
  }
  for (const s of spo2) if (s.id && s.value) out.push({ kind: 'spo2', at: s.startDate, id: s.id, from: from(s), value: s.value });
  out.push(...lastPerHour(hr.filter((s) => s.id && s.value).map((s) => ({ kind: 'heart_rate' as const, at: s.startDate, id: s.id as string, from: from(s), value: s.value }))));
  return out;
};

// ---------------------------------------------------------------------------
// Android: Health Connect (react-native-health-connect)
// ---------------------------------------------------------------------------
type HC = typeof import('react-native-health-connect');
let hc: HC | null | undefined;
const healthConnect = (): HC | null => {
  if (hc !== undefined) return hc;
  try {
    // The library looks up its native part the moment it loads, so check first.
    hc = Platform.OS === 'android' && TurboModuleRegistry.get('HealthConnect') ? (require('react-native-health-connect') as HC) : null;
  } catch {
    hc = null;
  }
  return hc;
};

const HC_READ = ['BloodPressure', 'BloodGlucose', 'OxygenSaturation', 'HeartRate'] as const;
const HC_SDK_AVAILABLE = 3;

const androidReady = async (C: HC): Promise<boolean> => {
  try {
    if ((await C.getSdkStatus()) !== HC_SDK_AVAILABLE) return false;
    return await C.initialize();
  } catch {
    return false;
  }
};

const androidAsk = async (C: HC): Promise<boolean> => {
  if (!(await androidReady(C))) return false;
  const granted = await C.requestPermission(HC_READ.map((recordType) => ({ accessType: 'read' as const, recordType })));
  return granted.length > 0;
};

const androidAll = async <T extends (typeof HC_READ)[number]>(C: HC, type: T, since: Date, until: Date) => {
  const out: Awaited<ReturnType<typeof C.readRecords<T>>>['records'] = [];
  let pageToken: string | undefined;
  do {
    const res = await C.readRecords(type, { timeRangeFilter: { operator: 'between', startTime: since.toISOString(), endTime: until.toISOString() }, pageToken, pageSize: 1000 });
    out.push(...res.records);
    pageToken = res.pageToken || undefined;
  } while (pageToken && out.length < 20000);
  return out;
};

const ANDROID_NAMES: [RegExp, string][] = [[/samsung/i, 'Samsung Health'], [/google\.android\.apps\.fitness/i, 'Google Fit'], [/fitbit/i, 'Fitbit'], [/omron/i, 'OMRON'], [/withings/i, 'Withings'], [/garmin/i, 'Garmin']];
const androidFrom = (origin: string | undefined) => (origin ? ANDROID_NAMES.find(([r]) => r.test(origin))?.[1] ?? origin : 'Health Connect');

const androidRead = async (C: HC, since: Date, until: Date): Promise<Reading[]> => {
  const safe = <T,>(p: Promise<T[]>) => p.catch(() => [] as T[]);
  const [bp, glucose, spo2, hr] = await Promise.all([
    safe(androidAll(C, 'BloodPressure', since, until)),
    safe(androidAll(C, 'BloodGlucose', since, until)),
    safe(androidAll(C, 'OxygenSaturation', since, until)),
    safe(androidAll(C, 'HeartRate', since, until)),
  ]);
  const out: Reading[] = [];
  for (const r of bp) {
    const id = r.metadata?.id;
    if (id) out.push({ kind: 'bp', at: r.time, id, from: androidFrom(r.metadata?.dataOrigin), systolic: r.systolic.inMillimetersOfMercury, diastolic: r.diastolic.inMillimetersOfMercury });
  }
  for (const r of glucose) {
    const id = r.metadata?.id;
    if (id) out.push({ kind: 'glucose', at: r.time, id, from: androidFrom(r.metadata?.dataOrigin), value: r.level.inMilligramsPerDeciliter, unit: 'mg/dL', cgm: isCgmSource(r.metadata?.dataOrigin) });
  }
  for (const r of spo2) {
    const id = r.metadata?.id;
    if (id) out.push({ kind: 'spo2', at: r.time, id, from: androidFrom(r.metadata?.dataOrigin), value: r.percentage });
  }
  const beats: Reading[] = [];
  for (const r of hr) {
    const id = r.metadata?.id;
    if (!id) continue;
    r.samples.forEach((s, i) => beats.push({ kind: 'heart_rate', at: s.time, id: `${id}:${i}`, from: androidFrom(r.metadata?.dataOrigin), value: s.beatsPerMinute }));
  }
  out.push(...lastPerHour(beats));
  return out;
};

// ---------------------------------------------------------------------------
// What screens call
// ---------------------------------------------------------------------------
export const healthStoreName = Platform.OS === 'ios' ? 'Apple Health' : 'Health Connect';
export const healthAvailable = (): boolean => (Platform.OS === 'ios' ? appleHealth() : healthConnect()) !== null;

const prefKey = (memberId: number, what: 'on' | 'last') => `health_${what}_${memberId}`;
export const healthOn = (memberId: number): boolean => getShellPref(prefKey(memberId, 'on')) === '1';
export const lastHealthSync = (memberId: number): string | null => getShellPref(prefKey(memberId, 'last')) || null;

/** Is it switched on at EmbraceHealthAI for this member, and when did a phone last send. */
export const serverStatus = (): Promise<ServerStatus> => mainApi<ServerStatus>('/trackers/device-readings');

/** The member turned it on: the phone asks, then a first sync. */
export const turnOnHealth = async (memberId: number): Promise<'on' | 'denied' | 'unavailable'> => {
  let ok = false;
  if (Platform.OS === 'ios') {
    const H = appleHealth();
    if (!H) return 'unavailable';
    ok = await iosAsk(H);
  } else {
    const C = healthConnect();
    if (!C) return 'unavailable';
    ok = await androidAsk(C).catch(() => false);
  }
  if (!ok) return 'denied';
  setShellPref(prefKey(memberId, 'on'), '1');
  return 'on';
};

/** Stops sending. What's already in EmbraceHealthAI stays; the member removes access in the phone's own settings. */
export const turnOffHealth = (memberId: number) => setShellPref(prefKey(memberId, 'on'), '');

export const openHealthSettings = () => {
  const C = healthConnect();
  if (C) C.openHealthConnectSettings();
};

let syncing = false;

/** Read what's new and send it. Returns the server's counts, or null when nothing ran. */
export const syncHealth = async (memberId: number): Promise<SyncResult | null> => {
  if (syncing || !healthOn(memberId)) return null;
  syncing = true;
  try {
    const until = new Date();
    const last = lastHealthSync(memberId);
    // A small overlap: a reading saved late by its app still arrives; repeats are counted as duplicates.
    const since = last ? new Date(new Date(last).getTime() - 2 * 60 * 60 * 1000) : new Date(until.getTime() - FIRST_DAYS * 86400000);
    let readings: Reading[] = [];
    if (Platform.OS === 'ios') {
      const H = appleHealth();
      if (!H) return null;
      readings = await iosRead(H, since, until);
    } else {
      const C = healthConnect();
      if (!C || !(await androidReady(C))) return null;
      readings = await androidRead(C, since, until);
    }
    const total: SyncResult = { saved: 0, duplicate: 0, skipped: { cgm: 0, not_live: 0, invalid: 0, unknown: 0 } };
    // Always one call, even with nothing new, so the main app shows when this phone last synced.
    for (let i = 0; i === 0 || i < readings.length; i += BATCH) {
      const r = await mainApi<SyncResult>('/trackers/device-readings', { method: 'POST', body: { platform: Platform.OS, readings: readings.slice(i, i + BATCH) } });
      total.saved += r.saved;
      total.duplicate += r.duplicate;
      for (const k of Object.keys(total.skipped) as (keyof SyncResult['skipped'])[]) total.skipped[k] += r.skipped?.[k] ?? 0;
    }
    setShellPref(prefKey(memberId, 'last'), until.toISOString());
    return total;
  } finally {
    syncing = false;
  }
};

/** From the root layout: on open, at most every 6 hours, if the member turned it on. Never asks. */
export const autoSyncHealth = async (memberId: number): Promise<void> => {
  if (!healthOn(memberId) || !healthAvailable()) return;
  const last = lastHealthSync(memberId);
  if (last && Date.now() - new Date(last).getTime() < AUTO_EVERY_MS) return;
  await syncHealth(memberId).catch(() => undefined);
};
