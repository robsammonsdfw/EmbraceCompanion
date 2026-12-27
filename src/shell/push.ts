// ============================================================================
// Phone notifications (COMPANION_APP_PLAN.md §2.5 in EmbraceMacro's docs/; built with
// Neighborhood NC3 so Flash alerts and booking updates reach the phone).
//
// - The member turns them on (Home card or Settings). Only then does the phone ask
//   for permission; the Expo push token is sent to the main API (POST /companion/devices).
// - On sign-in, a phone that already allowed notifications registers again (the token
//   can change), and on sign-out it is dropped (DELETE /companion/devices).
// - The server decides what each notification says. Health ones only ever say
//   "You have a new update in EmbraceHealthAI" on the lock screen.
// - Tapping one opens the page it's about in the main app (data.open).
//
// THE BUILD. expo-notifications is a native library, so it only works in a build made
// after it was added (version 1.3.0). In an older build its native part is missing:
// this file then does nothing and every function says "not available".
// ============================================================================

import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import { Platform } from 'react-native';

import { MAIN_API_URL, MAIN_APP_URL } from './config';
import { request } from './http';
import { getShellPref, setShellPref } from './storage';

type NotificationsApi = typeof import('expo-notifications');
let mod: NotificationsApi | null | undefined;

/** The library, once its native part is known to be in this build. */
const notifications = (): NotificationsApi | null => {
  if (mod !== undefined) return mod;
  try {
    mod = requireOptionalNativeModule('ExpoPushTokenManager') ? (require('expo-notifications') as NotificationsApi) : null;
  } catch {
    mod = null;
  }
  return mod;
};

export const pushAvailable = (): boolean => notifications() !== null;

const TOKEN_PREF = 'push_token';
const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

export type PushState = 'unavailable' | 'off' | 'denied' | 'on';

/** Where things stand, without asking the member anything. */
export const pushState = async (): Promise<PushState> => {
  const N = notifications();
  if (!N) return 'unavailable';
  const p = await N.getPermissionsAsync();
  if (p.granted) return getShellPref(TOKEN_PREF) ? 'on' : 'off';
  return p.canAskAgain ? 'off' : 'denied';
};

const register = async (sessionToken: string, N: NotificationsApi): Promise<boolean> => {
  if (Platform.OS === 'android') {
    await N.setNotificationChannelAsync('default', { name: 'EmbraceHealthAI', importance: N.AndroidImportance.HIGH });
  }
  const id = projectId();
  if (!id) return false;
  const { data } = await N.getExpoPushTokenAsync({ projectId: id });
  await request(MAIN_API_URL, '/companion/devices', {
    method: 'POST',
    token: sessionToken,
    body: { token: data, platform: Platform.OS, appVersion: Constants.expoConfig?.version ?? '' },
  });
  setShellPref(TOKEN_PREF, data);
  return true;
};

/** The member asked for phone notifications: ask the phone, then register. */
export const turnOnPush = async (sessionToken: string): Promise<PushState> => {
  const N = notifications();
  if (!N) return 'unavailable';
  let p = await N.getPermissionsAsync();
  if (!p.granted && p.canAskAgain) p = await N.requestPermissionsAsync();
  if (!p.granted) return 'denied';
  return (await register(sessionToken, N)) ? 'on' : 'off';
};

/** After sign-in: if this phone already allowed notifications, register it for this member. Never asks. */
export const refreshPush = async (sessionToken: string): Promise<void> => {
  const N = notifications();
  if (!N) return;
  try {
    if ((await N.getPermissionsAsync()).granted) await register(sessionToken, N);
  } catch {
    // Offline or the server refused: the next open tries again.
  }
};

/** On sign-out: this phone stops getting that member's notifications. */
export const forgetPush = async (sessionToken: string): Promise<void> => {
  const token = getShellPref(TOKEN_PREF);
  if (!token) return;
  setShellPref(TOKEN_PREF, '');
  await request(MAIN_API_URL, '/companion/devices', { method: 'DELETE', token: sessionToken, body: { token } }).catch(() => undefined);
};

/** Companion screens a reminder made on this phone may open (data.screen). */
const SCREENS = ['/snoring'] as const;

const openFrom = (data: unknown) => {
  const screen = (data as { screen?: unknown } | null)?.screen;
  if (typeof screen === 'string' && (SCREENS as readonly string[]).includes(screen)) { router.push(screen as (typeof SCREENS)[number]); return; }
  const open = (data as { open?: unknown } | null)?.open;
  // Only paths on the main app: never a link a notification could carry elsewhere.
  if (typeof open === 'string' && /^\/[A-Za-z0-9/?=&._-]*$/.test(open)) void Linking.openURL(new URL(open, MAIN_APP_URL).toString());
};

/** Called once from the root layout: show notifications while the app is open, and handle taps. */
export const startPush = (): (() => void) => {
  const N = notifications();
  if (!N) return () => undefined;
  N.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  // Opened by tapping a notification while the app was closed.
  void N.getLastNotificationResponseAsync().then((r) => {
    if (r) openFrom(r.notification.request.content.data);
  }).catch(() => undefined);
  const sub = N.addNotificationResponseReceivedListener((r) => openFrom(r.notification.request.content.data));
  return () => sub.remove();
};

// ---------------------------------------------------------------------------
// Reminders made on this phone (no server): a daily notification at a set time,
// such as the Snoring Tracker's bedtime reminder. Needs the notification
// permission only, not the push sign-up. Same build rule as above.
// ---------------------------------------------------------------------------

const reminderPref = (key: string) => `reminder.${key}`;

/**
 * Sets (or replaces) a daily reminder at "HH:MM". Asks for permission if it hasn't been asked.
 * Returns 'unavailable' in a build without notifications, 'denied' if the member said no.
 */
export const setDailyReminder = async (key: string, hhmm: string, content: { title: string; body: string; screen: (typeof SCREENS)[number] }): Promise<'on' | 'denied' | 'unavailable'> => {
  const N = notifications();
  if (!N) return 'unavailable';
  let p = await N.getPermissionsAsync();
  if (!p.granted && p.canAskAgain) p = await N.requestPermissionsAsync();
  if (!p.granted) return 'denied';
  await cancelDailyReminder(key);
  if (Platform.OS === 'android') {
    await N.setNotificationChannelAsync('reminders', { name: 'Reminders', importance: N.AndroidImportance.DEFAULT });
  }
  const [hour, minute] = hhmm.split(':').map(Number);
  const id = await N.scheduleNotificationAsync({
    content: { title: content.title, body: content.body, data: { screen: content.screen } },
    trigger: { type: N.SchedulableTriggerInputTypes.DAILY, hour, minute, channelId: 'reminders' },
  });
  setShellPref(reminderPref(key), id);
  return 'on';
};

export const cancelDailyReminder = async (key: string): Promise<void> => {
  const N = notifications();
  const id = getShellPref(reminderPref(key));
  setShellPref(reminderPref(key), '');
  if (N && id) await N.cancelScheduledNotificationAsync(id).catch(() => undefined);
};
