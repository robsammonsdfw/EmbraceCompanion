// ============================================================================
// Crash reports (launch readiness Phase 3, LAUNCH_PHASE3_SPEC.md §3 in
// EmbraceMacro's claude/ folder)
//
// Sentry's free plan: crashes and release health (how many sessions ended in a
// crash), which the main app reads hourly into Super Admin › System.
//
// NOTHING HEALTH-RELATED MAY REACH SENTRY. Sentry signs a BAA only on its paid
// Business plan, so:
//   - no personal data (sendDefaultPii off), and the member is their numeric
//     id only, never an email or a name;
//   - no screenshots, no view hierarchy, no network or console breadcrumbs.
//     The only breadcrumbs kept are screen changes, with no query string;
//   - every message and exception text is masked before it is sent: emails
//     become [email], every run of digits becomes #, at most 200 characters.
//
// THE BUILD. @sentry/react-native is a native library, so it only works in a
// build made after it was added (the next one). In an older build the native
// part is missing: this file then does nothing at all, and the app runs as
// before. That is also why the library is only loaded once its native part
// has been found.
//
// Set up with the EAS environment variable EXPO_PUBLIC_SENTRY_DSN (the
// project's DSN). Without it, nothing is sent. Release = the app version and
// build (Sentry's own default). Environment = "<EAS channel>-<ios|android>":
// Sentry's session statistics can't be split by phone platform any other way,
// and the admin needs iPhone and Android apart.
// ============================================================================

import * as Updates from 'expo-updates';
import { NativeModules, Platform, TurboModuleRegistry } from 'react-native';

type SentryEvent = {
  message?: string;
  exception?: { values?: { type?: string; value?: string }[] };
  user?: unknown;
  request?: unknown;
  breadcrumbs?: { category?: string; message?: string; data?: Record<string, unknown> }[];
  extra?: unknown;
};
type Breadcrumb = { category?: string; message?: string; data?: Record<string, unknown> };
type SentryApi = {
  init: (options: Record<string, unknown>) => void;
  setUser: (user: { id: string } | null) => void;
};

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN ?? '';

/** Spec rule 1: emails → [email], every run of digits → #, at most 200 characters. */
export const mask = (value: unknown): string =>
  String(value ?? '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);

const nativePresent = (): boolean => {
  try {
    return !!(TurboModuleRegistry.get('RNSentry') ?? (NativeModules as Record<string, unknown>).RNSentry);
  } catch {
    return false;
  }
};

let sentry: SentryApi | null = null;

const cleanEvent = (event: SentryEvent): SentryEvent => {
  if (event.message) event.message = mask(event.message);
  for (const v of event.exception?.values ?? []) {
    if (v.value) v.value = mask(v.value);
  }
  delete event.request;
  delete event.extra;
  const user = event.user as { id?: unknown } | undefined;
  event.user = user?.id ? { id: String(user.id) } : undefined;
  return event;
};

// Screen changes only, without a query string. Everything else (taps, which
// carry the text on screen; network calls; console lines) is dropped.
const cleanBreadcrumb = (b: Breadcrumb): Breadcrumb | null => {
  if (b.category !== 'navigation') return null;
  const strip = (v: unknown) => (typeof v === 'string' ? mask(v.split('?')[0]) : undefined);
  return { category: 'navigation', message: b.message ? mask(b.message.split('?')[0]) : undefined, data: { from: strip(b.data?.from), to: strip(b.data?.to) } };
};

/** Once, at start-up. Does nothing in an older build or without a DSN. Never throws. */
export const initCrashReports = () => {
  if (sentry || !DSN || !nativePresent()) return;
  try {
    // Loaded only once the native part is known to be there (see above).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const api = require('@sentry/react-native') as SentryApi;
    api.init({
      dsn: DSN,
      environment: `${Updates.channel || (__DEV__ ? 'development' : 'unknown')}-${Platform.OS === 'ios' ? 'ios' : 'android'}`,
      sendDefaultPii: false,
      enableAutoSessionTracking: true,
      attachScreenshot: false,
      attachViewHierarchy: false,
      enableCaptureFailedRequests: false,
      maxBreadcrumbs: 30,
      beforeBreadcrumb: cleanBreadcrumb,
      beforeSend: cleanEvent,
    });
    sentry = api;
  } catch {
    sentry = null;
  }
};

/** The signed-in member's numeric id (or null when signed out). Never an email. */
export const setCrashUser = (id: number | null) => {
  try {
    sentry?.setUser(id === null ? null : { id: String(id) });
  } catch {
    // never mind
  }
};
