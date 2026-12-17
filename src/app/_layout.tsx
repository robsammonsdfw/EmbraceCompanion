import {
  BarlowCondensed_600SemiBold,
  BarlowCondensed_700Bold,
  BarlowCondensed_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/barlow-condensed';
import {
  Outfit_100Thin,
  Outfit_200ExtraLight,
  Outfit_300Light,
  Outfit_400Regular,
  Outfit_500Medium,
  Outfit_600SemiBold,
  Outfit_700Bold,
  Outfit_800ExtraBold,
  Outfit_900Black,
} from '@expo-google-fonts/outfit';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, AppState, Pressable, View } from 'react-native';

import { loadSession, useSession } from '@/shell/auth';
import { useLinkSignIn } from '@/shell/linkSignIn';
// Defines the location task before the system delivers points to it.
import '@/shell/location';
import { initCrashReports, setCrashUser } from '@/shell/crashReports';
import { SignIn } from '@/shell/SignIn';
import { useAppOpen } from '@/shell/tracking';
import { useTheme } from '@/shell/theme';
import { Ionicons } from '@/shell/ui';
import { processUploads, startUploads } from '@/shell/uploads';
import { autoSyncHealth } from '@/shell/healthStore';
import { refreshPush, startPush } from '@/shell/push';

// A tool opened from a link still has Home behind it, so Back works.
export const unstable_settings = { initialRouteName: 'index' };

// The names here are the names in theme.ts (font.*): Outfit for names and
// headlines, thin to black, and Barlow Condensed for numbers.
const FONTS = {
  Outfit_100Thin, Outfit_200ExtraLight, Outfit_300Light, Outfit_400Regular, Outfit_500Medium,
  Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold, Outfit_900Black,
  BarlowCondensed_600SemiBold, BarlowCondensed_700Bold, BarlowCondensed_800ExtraBold,
};

// Crash reports, as early as possible (does nothing in a build made before Sentry was added).
initCrashReports();

// Keep the splash up until the fonts are in, so numbers never jump.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const t = useTheme();
  const session = useSession();
  const link = useLinkSignIn();
  const [fontsLoaded, fontError] = useFonts(FONTS);
  // Once a day, and on every open from a tracked link: where members came from (launch Phase 2).
  useAppOpen(!!session);

  useEffect(() => {
    void loadSession();
    const stopUploads = startUploads();
    // Phone notifications: show them while open, open the right page when tapped (push.ts).
    const stopPush = startPush();
    return () => { stopUploads(); stopPush(); };
  }, []);

  // A phone that already allowed notifications registers for whoever signs in.
  const sessionToken = session ? session.token : null;
  useEffect(() => { if (sessionToken) void refreshPush(sessionToken); }, [sessionToken]);

  // Phone health readings (U8): if the member turned them on, send what's new (at most every 6 hours).
  const memberId = session ? session.member.id : null;
  useEffect(() => {
    if (!memberId) return;
    void autoSyncHealth(memberId);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void autoSyncHealth(memberId); });
    return () => sub.remove();
  }, [memberId]);

  useEffect(() => { if (fontsLoaded || fontError) void SplashScreen.hideAsync().catch(() => undefined); }, [fontsLoaded, fontError]);

  // Crash reports name the member by their numeric id only.
  useEffect(() => { setCrashUser(session ? session.member.id : null); }, [session]);

  // Uploads wait while signed out; send them as soon as someone signs in.
  useEffect(() => { if (session) void processUploads(); }, [session]);

  if (!fontsLoaded && !fontError) return null;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <StatusBar style={t.statusBar} />
      <Stack
        screenOptions={{
          headerTintColor: t.accent,
          headerTitleStyle: { color: t.text, fontWeight: '800' },
          headerStyle: { backgroundColor: t.bg },
          headerShadowVisible: false,
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        <Stack.Screen
          name="index"
          options={{
            title: '',
            headerRight: () => (
              <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push('/settings')} hitSlop={12}>
                <Ionicons name="settings-outline" size={24} color={t.text} />
              </Pressable>
            ),
          }}
        />
        <Stack.Screen name="run/start" options={{ title: 'Activity' }} />
        <Stack.Screen name="run/live" options={{ title: 'Activity' }} />
        <Stack.Screen name="run/shots" options={{ title: 'Runcam shots' }} />
        <Stack.Screen name="msk" options={{ title: 'Advanced MSK Health' }} />
        <Stack.Screen name="hrv" options={{ title: 'HRV check' }} />
        <Stack.Screen name="snoring/index" options={{ title: 'Snoring Tracker' }} />
        <Stack.Screen name="snoring/live" options={{ title: 'Snoring Tracker', gestureEnabled: false }} />
        <Stack.Screen name="snoring/report" options={{ title: 'Your night' }} />
        <Stack.Screen name="snoring/pick" options={{ title: 'Choose' }} />
        <Stack.Screen name="snoring/article" options={{ title: 'Learn' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="health-data" options={{ title: 'Health data' }} />
        <Stack.Screen name="delete-account" options={{ title: 'Delete account' }} />
        <Stack.Screen name="proof/runcam" options={{ title: 'Runcam proof' }} />
        <Stack.Screen name="+not-found" options={{ headerShown: false }} />
      </Stack>

      {session === undefined || link.working ? (
        <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={t.accent} size="large" />
        </View>
      ) : session === null ? (
        <SignIn notice={link.problem} />
      ) : null}
    </View>
  );
}
