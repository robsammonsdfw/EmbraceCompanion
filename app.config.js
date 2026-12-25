// EmbraceHealthAI Companion — see docs in EmbraceMacro: COMPANION_APP_PLAN.md.
// Plain JavaScript on purpose: every tool that reads it (EAS CLI included)
// can load it, whatever its Node version.
// ios/ and android/ are generated from this file at build time (Continuous
// Native Generation). Never create or edit them by hand.

const fs = require('fs');
const path = require('path');

const BUNDLE_ID = 'ai.embracehealth.companion';
// Android phone notifications need Firebase's google-services.json at the project root (see
// docs/NEIGHBORHOOD_NC3.md in EmbraceMacro). Until it's added, Android builds work as before without push.
const GOOGLE_SERVICES = fs.existsSync(path.join(__dirname, 'google-services.json')) ? './google-services.json' : undefined;
const LINK_HOST = 'go.embracehealth.ai';
const MIC_TEXT =
  'The Companion uses the microphone for two things you start yourself: listening to your music for a few seconds to find its beat, and the Snoring Tracker, which listens through the night while your phone is locked. Sound is analysed on your phone; only the numbers are saved, and clips are kept on your phone only if you turn them on.';
const CAMERA_TEXT =
  'The Companion uses the camera for three things you start yourself: a pulse or HRV check, which reads the colour of your fingertip and keeps no picture; Runcam, which takes photos and short clips of your activity with your numbers on them; and an Advanced MSK Health check, which follows how you move to score your movement. Photos and clips stay on your phone unless you share them. For fitness use only, not a medical device.';
const SAVE_PHOTOS_TEXT = 'The Companion saves the Runcam photos and clips you choose to your photo library.';
// The Companion never reads the library. Apple still wants this text in the
// build, because the photo library code inside the app is able to read (the
// same check that rejected a build without the microphone text, ITMS-90683).
// The app only ever asks for the save-only permission, so members never see it.
const READ_PHOTOS_TEXT =
  'The Companion only saves the Runcam photos and clips you choose to your photo library. It does not look at your other photos.';
// Advanced MSK Health (Sency, src/modules/msk). Release builds are shrunk (R8),
// and Sency's SDK and its React Native bridge read their own classes by name,
// so both are kept as they are.
// Health data (src/shell/healthStore.ts, U8): read only. Nothing is written to Apple Health or Health Connect.
const HEALTH_READ_TEXT =
  'If you turn on Health data in Settings, the Companion reads your blood pressure, glucose, blood oxygen, heart rate and water and saves them to your EmbraceHealthAI Symptoms & Trackers and Hydration.';
const HEALTH_WRITE_TEXT =
  'The EmbraceHealthAI Companion only reads from Apple Health. It never saves or changes anything in Apple Health.';
const HEALTH_CONNECT_READ = ['BLOOD_PRESSURE', 'BLOOD_GLUCOSE', 'OXYGEN_SATURATION', 'HEART_RATE', 'HYDRATION'].map(
  (t) => `android.permission.health.READ_${t}`,
);
const SENCY_MAVEN_REPO = 'https://artifacts.sency.ai/artifactory/release/';
const SENCY_PROGUARD_RULES = [
  '# Sency (Advanced MSK Health): the SDK and its React Native bridge.',
  '-keep class com.sency.** { *; }',
  '-keep class com.smkituilibrary.** { *; }',
].join('\n');

/** @type {import('expo/config').ExpoConfig} */
const config = {
  owner: 'rsammons',
  name: 'EmbraceHealthAI Companion',
  slug: 'embracehealthai-companion',
  version: '1.3.0',
  orientation: 'portrait',
  // A phone app only. Without this line Expo counts the web as a platform too,
  // and `eas update` (which publishes for every platform) stops with "you're
  // trying to use web support" because the web packages aren't installed.
  platforms: ['ios', 'android'],
  icon: './assets/images/icon.png',
  // For development builds only. The web apps never open the Companion with
  // this scheme; they use https://go.embracehealth.ai links.
  scheme: 'embracehealthai',
  // Light and dark: the app follows the phone unless the member picks one in Settings.
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    associatedDomains: [`applinks:${LINK_HOST}`],
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSCameraUsageDescription: CAMERA_TEXT,
    },
  },
  android: {
    package: BUNDLE_ID,
    ...(GOOGLE_SERVICES ? { googleServicesFile: GOOGLE_SERVICES } : {}),
    adaptiveIcon: {
      backgroundColor: '#FFFFFF',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    // Steps on walks (Android 10+); the camera for the pulse check, the HRV
    // check, Runcam and Advanced MSK Health.
    // Health data (U8): read-only Health Connect permissions, asked only when the member turns it on.
    permissions: ['android.permission.ACTIVITY_RECOGNITION', 'android.permission.CAMERA', ...HEALTH_CONNECT_READ],
    // Runcam only saves to the gallery. Nothing in the app may read it, so the
    // read permissions the photo library package would add are taken out.
    blockedPermissions: [
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      'android.permission.ACCESS_MEDIA_LOCATION',
    ],
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [{ scheme: 'https', host: LINK_HOST }],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#FFFFFF',
        image: './assets/images/splash-icon.png',
        imageWidth: 180,
        dark: { backgroundColor: '#000000', image: './assets/images/splash-icon.png' },
      },
    ],
    [
      'expo-location',
      {
        // Runs are started in the app, so "While Using" is all we ask for.
        locationWhenInUsePermission:
          'The Companion tracks your route, distance and pace during activities you start, including while your phone is locked.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: 'The Companion counts your steps during walks.',
        isIosBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
        androidForegroundServiceIcon: './assets/images/notification-icon.png',
      },
    ],
    'expo-sqlite',
    // Phone notifications (src/shell/push.ts): Flash alerts, booking updates and the bell's other alerts.
    ['expo-notifications', { color: '#0F172A', icon: './assets/images/notification-icon.png' }],
    ['expo-secure-store', { faceIDPermission: false }],
    // Spoken cues keep playing with the screen locked (adds the audio background mode on iPhone).
    // The microphone text must be set here too: microphonePermission: false
    // removes the key, and Apple rejects the build without it (ITMS-90683).
    ['expo-audio', { enableBackgroundPlayback: true, microphonePermission: MIC_TEXT }],
    ['expo-sensors', { motionPermission: 'The Companion counts your steps during walks.' }],
    '@maplibre/maplibre-react-native',
    // Heart-rate straps, with readings while the phone is locked during an activity.
    [
      'react-native-ble-plx',
      {
        isBackgroundEnabled: true,
        modes: ['central'],
        neverForLocation: true,
        bluetoothAlwaysPermission:
          'The Companion connects to your heart-rate monitor and reads your heart rate during activities you start.',
      },
    ],
    // Runcam's clip export library needs iOS 16 but asks for 15.1; build it for 16.4.
    './plugins/withNitroMediaKitIos',
    // Advanced MSK Health: Sency's SDK (@sency/react-native-smkit-ui).
    //   Android: where Gradle finds the SDK, and what the shrinker must keep.
    //   iPhone:  where CocoaPods finds the SDK, and how it links (the plugin's header).
    [
      'expo-build-properties',
      // minSdkVersion 26 (Android 8): Health Connect needs it (U8).
      // buildArchs: Android phones (the two arm kinds) and emulators on Intel computers or in the cloud (x86_64), so
      // the same build goes to testers and can be checked in Expo's browser simulator. Only old 32-bit x86 is left out.
      // The first build ran 41 minutes before it stopped; the free Expo plan's limit is 45, paid plans' is 2 hours.
      {
        android: {
          minSdkVersion: 26,
          buildArchs: ['armeabi-v7a', 'arm64-v8a', 'x86_64'],
          extraMavenRepos: [SENCY_MAVEN_REPO],
          extraProguardRules: SENCY_PROGUARD_RULES,
        },
      },
    ],
    // Health data (U8, src/shell/healthStore.ts). iPhone: the HealthKit capability and its texts.
    // Android: what Health Connect needs to show the Companion's privacy note.
    // Read only and no background delivery: it reads when the app opens. Apple still requires the
    // update text because the HealthKit library can write (App Store Connect error 90683, Dec 17).
    ['@kingstinct/react-native-healthkit', { NSHealthShareUsageDescription: HEALTH_READ_TEXT, NSHealthUpdateUsageDescription: HEALTH_WRITE_TEXT, background: false }],
    'react-native-health-connect',
    './plugins/withSencyPods',
    // Android: a class Sency's SDK is missing, without which the release build stops.
    './plugins/withSencyAndroid',
    // Runcam: save a photo or clip to Photos. Save-only (see READ_PHOTOS_TEXT).
    [
      'expo-media-library',
      {
        photosPermission: READ_PHOTOS_TEXT,
        savePhotosPermission: SAVE_PHOTOS_TEXT,
        isAccessMediaLocationEnabled: false,
        granularPermissions: [],
      },
    ],
    // The microphone: a few seconds of your music for its beat, and the Snoring
    // Tracker all night with the phone locked (src/modules/snoring).
    //   iPhone:  the audio background mode (expo-audio adds it too) keeps recording going.
    //   Android: the library's foreground service, declared as a microphone service,
    //            runs while its "Snoring Tracker is listening" notification shows.
    [
      'react-native-audio-api',
      {
        iosBackgroundMode: true,
        androidForegroundService: true,
        androidFSTypes: ['microphone'],
        androidFSStopWithTask: true,
        androidPermissions: [
          'android.permission.RECORD_AUDIO',
          'android.permission.FOREGROUND_SERVICE',
          'android.permission.FOREGROUND_SERVICE_MICROPHONE',
          'android.permission.POST_NOTIFICATIONS',
        ],
        iosMicrophonePermission: MIC_TEXT,
      },
    ],
    // Crash reports (src/shell/crashReports.ts): Sentry's native part. Needs a new build.
    // Uploading source maps (readable stack traces) is off in eas.json
    // (SENTRY_DISABLE_AUTO_UPLOAD) until a Sentry auth token is added to EAS.
    ['@sentry/react-native/expo', { url: 'https://sentry.io/' }],
  ],
  experiments: {
    reactCompiler: true,
  },
  extra: {
    // Expo project @rsammons/embracehealthai-companion
    eas: { projectId: '9923e540-a501-4491-8006-c4aca8f5c796' },
  },
  // Over-the-air updates (EAS Update): JavaScript-only changes reach installed
  // builds without a rebuild. A build only takes updates made for its own
  // app version, so a version bump needs a new build.
  runtimeVersion: { policy: 'appVersion' },
  updates: {
    url: 'https://u.expo.dev/9923e540-a501-4491-8006-c4aca8f5c796',
  },
};

module.exports = config;
