# EmbraceHealthAI Companion — working in this repo

The phone app (React Native, Expo SDK 58) that the EmbraceHealthAI web apps open for what a
website can't do. Version 1 is iStride's live activity dashboard (runs, rides, walks; tracking with
the screen locked) and phone alerts for all three apps. Advanced MSK Health (Sency's movement
checks) was added Nov 24, 2026. The body scanner comes later.

- **The plan:** `COMPANION_APP_PLAN.md`.
- **What each app adds:** `COMPANION_APP_FOR_APPS.md`.

Both live in the EmbraceMacro repo (`docs/`) and the EmbraceMainApp Project.

Read `AGENTS.md` too. It's Expo's own guidance: check the SDK 58 docs before using an Expo API, and
never hand-edit `ios/` or `android/`.

## Who owns what
| Folder | Owner |
|---|---|
| `src/app/`, `src/shell/`, `app.config.js`, `eas.json`, `go-site/`, `src/modules/snoring/` | Main app (EmbraceMacro) session |
| `src/modules/run/` | iStride session |
| `src/modules/msk/`, `plugins/withSencyPods.js` | SencyMSK session |

- **Other folders.** A module session changes only its own folder. If it needs something from the
  shell (a new service, permission, library or route), it asks Rob, and the main app session adds
  it.
- **Native changes.** New native libraries and permissions need a new build and store review, so
  they're planned.
- **One session at a time.** Only one session works in this repo at a time. Always `git pull`
  before editing.

## Advanced MSK Health (Sency)
- **What it is.** `https://go.embracehealth.ai/msk` opens `src/modules/msk/MskScreen.tsx`. The main
  app links to it from Body + Fitness › Form Checker › Advanced MSK Health.
- **The SDK.** `@sency/react-native-smkit-ui`, pinned to an exact version. Only
  `src/modules/msk/sency.ts` imports it. The build settings it needs are in `app.config.js`
  (`expo-build-properties`) and `plugins/withSencyPods.js` (iPhone).
- **2.5.2 (Dec 27 2026, version 1.4.0).** Upgraded from 2.4.4 after the first iPhone test showed the skeleton but no voice
  and no instructions. Before every check `sency.ts` turns on the phone and body calibration voices (off unless set),
  audio mixing and Sency's sound-source button, and puts the phone's audio mode back to normal. Test builds show Sency's
  own diagnostics under the result. The Android workaround for 2.4.4 (`scripts/patchSencyAndroid.js`) is gone.
- **The key.** EAS environment variable `EXPO_PUBLIC_SENCY_AUTH_KEY`, set for every environment
  (development, preview, production). Without it the screen says "Not set up yet".
- **Older builds.** A build made before the SDK was added shows "Update the Companion app" on that
  screen. Everything else in it works as before.
- **Not verified here.** Claude's workspace can't run an iPhone or Android build, and Sency's own
  demo app runs this package on React Native's old architecture, which this app doesn't have. The
  first build on Expo's servers is the test.

## Workouts from the coach (Dec 29 2026)
- **What it is.** iStride starts a session from the member's coach (My Program) with an interval plan whose hard part has
  a name and a pace: `workLabel` ("Tempo", "Race pace", "Run") and `workAim` ("7:47 to 8:00 a mile") in
  `src/modules/run/calc/hiit.ts`. The voice, the interval card and the tiles use them; without them it's a sprint, as before.
- **Keep `calc/hiit.ts` identical to TempoRun's** `services/hiit.ts`: change it there first.
- **No new build.** It arrives as an update. An older version calls every hard part "Sprint".

## HRV check (the phone's camera)
- **What it is.** `https://go.embracehealth.ai/hrv` opens `src/shell/HrvCheck.tsx`: one minute with
  a fingertip over the back camera and its light. It measures HRV (RMSSD) and resting heart rate
  for a member with no watch, and saves both to the main app with `POST /health/reading`, source
  `companion`. Home has a row for it too. Hand-off and what was built: `COMPANION_HRV_CHECK.md`
  (EmbraceMacro `docs/`, and the EmbraceMainApp Project).
- **The maths.** `src/shell/hrv.ts`, shell-owned and pure (no phone code). It does not use or
  change `src/modules/run/calc/pulse.ts`, which stays identical to iStride's web copy.
- **`npm run check:hrv`** runs the maths on made-up fingertip signals with a known answer
  (`scripts/checkHrv.mjs`). Run it after any change to `hrv.ts`; it must pass before a push.
- **Frame times.** `PulseCamera` sends each sample's `taken`: the camera's own time for the frame,
  in whatever unit the phone uses (seconds on iPhone, billionths of a second on Android).
  `hrv.ts` works the unit out. The run module's pulse check ignores it.
- **Not verified here.** Built Dec 1, 2026 and never run on a phone. Every limit in `hrv.ts` is a
  starting point. Test builds show a line of working figures under the result, for comparing
  with a chest strap. Don't loosen a limit to make a reading appear without that comparison.
- **No new build needed.** It uses libraries already in the 1.1.0 build, so it arrives as an
  update. The camera wording in `app.config.js` now names the HRV check; that text only changes
  on phones with the next build.

## Snoring Tracker (D1, Dec 15 2026)
- **What it is.** `https://go.embracehealth.ai/snoring` opens `src/modules/snoring/SnoringHome.tsx`. The member starts
  tonight's recording; the phone listens all night locked; the morning report shows snoring %, snores, longest run,
  loudness (relative to the room), snoring by hour, ZQuiet yes/no, bed-partner rating and notes. Spec:
  `claude/AMIT_DEC15_PLAN.md` §3.1; what was built: `docs/SNORING_TRACKER_D1.md` (EmbraceMacro).
- **Never audio off the phone.** `detector.ts` (pure, `npm run check:snore`) turns samples into numbers and the audio is
  dropped. Only the numbers go to `POST /sleep/snoring/nights` through the upload queue. Recordings (`clips.ts`,
  on by default since v2) stay in the app's folder for 7 days; the member can save one with the share menu.
- **Not a diagnosis.** No apnea score and no condition named, ever; breathing interruptions are shown as words. Keep the
  disclaimer on every screen.
- **Background.** `react-native-audio-api` plugin: iPhone audio background mode; Android microphone foreground service
  shown while the recording notification is up. These are native settings: version 1.2.0 needs a new build.
- **`npm run check:snore`** must pass before a push that touches `detector.ts`.
- **v2 (Dec 16 2026, Amit's SnoreLab-style screens).** Bottom tabs Record / Results / Trends / Learn / Settings
  (`SnoringHome.tsx`), the night timeline and player, Summary / Breathing / Body / Insights (`NightView.tsx`), factor and
  remedy grids (`options.ts`, same keys as the server), bedtime sounds and the alarm (`sounds.ts`, react-native-audio-api's
  AudioContext: no new build), Learn articles from `GET /sleep/snoring/articles`. Detector `acoustic-2` adds the
  minute timeline and breathing (rate, interruptions). Recordings are **on by default** (Rob), 8 kHz, phone only, 7 days.
  Breathing is shown in words only; the per-hour count goes to the team for referrals. Spec: EmbraceMacro
  `docs/SNORING_TRACKER_V2.md`.
- **Nights from the account (Dec 30 2026).** When the tracker opens, `bringInAccountNights` (`nights.ts`) adds the nights in the member's
  account that this phone doesn't have (a new phone, a reinstall, the demo accounts). Never uploads, never changes a night recorded here;
  a copy goes when its night is deleted from the account. Each night carries its `owner`, so a second member on the same phone doesn't see
  the first one's. Recordings stay on the phone that made them. No new build.
- **v3 (Dec 26 2026, SnoreLab/SleepWatch charts).** Detector `acoustic-3` adds `breathing.series` (rate per 10 min, a band
  per minute, interruptions per hour); `charts.tsx` draws them with Views (no chart library). Summary: snores an hour on the
  Minimal/Light/Moderate/Heavy scale (15/60/150, same as the server). Body: heart rate and oxygen through the night and the
  night-time dip (from the server). Insights: ranked bars. **Smart wake-up** (on by default): in the 30 min before the
  alarm it rings at the first stirring (`isStirring`, pure, in check:snore), never later than the alarm. Watch sleep stages
  can't drive it: they only sync after waking. **Bedtime reminder**: a daily notification made on the phone
  (`setDailyReminder` in `src/shell/push.ts`, builds 1.3.0+). **Tip of the day** from approved Learn articles. The overview
  is in the main app; every night stays one tap away there. None of it needs a new build.

## Where members came from (launch Phase 2)
- **The spec:** `claude/LAUNCH_PHASE2_SPEC.md`. **What was built:** `docs/LAUNCH_PHASE2.md`. Both are in EmbraceMacro.
- **`src/shell/visitor.ts`.** This phone's visitor id, kept in `shell_prefs`. Sign-in sends it.
- **`src/shell/tracking.ts`, `useAppOpen`.** Called from the root layout. Sends `POST /track/app-open` once a day while
  signed in, and on every open from a link that carries `c`, `s`, `ref` or `utm_*` (with those parameters).
- **`src/shell/tracking.ts`, `shareLink(kind)`.** The short link for any share picture or clip, the run module's
  included. Call it when the member shares, not when a screen opens. Draw "Made with EmbraceHealthAI" when
  `showBadge` is true, and `text` when `showLink` is true. Null means share without it.
- **`go-site/index.html`.** Runs the shared cookie script (EmbraceMacro `docs/ehTrack.js`), pasted inline and
  unchanged, with site `go`. The tracked parameters go on to both the "open it" link and "Continue on the web".

## Crash reports (launch Phase 3)
- **The spec:** `claude/LAUNCH_PHASE3_SPEC.md`. **What was built:** `docs/LAUNCH_PHASE3.md`. Both are in EmbraceMacro.
- **`src/shell/crashReports.ts`.** Sentry (`@sentry/react-native`, the Expo plugin in `app.config.js`). It starts in the
  root layout, and the member is named by their numeric id only.
- **What may reach Sentry.** Nothing health-related: no PII, screenshots or view hierarchy, and no network, console or
  tap breadcrumbs. Every message is masked (digits → #, emails → [email]). Don't loosen any of this: Sentry has no BAA
  on the free plan.
- **The build.** It's a native library, so it only works in a build made after Dec 4, 2026. In an older build the
  native part is missing and the file does nothing, so updates still reach older builds.
- **The DSN.** EAS environment variable `EXPO_PUBLIC_SENTRY_DSN`. Without it, nothing is sent.
- **Source maps.** Uploading them (for readable stack traces) is off: `SENTRY_DISABLE_AUTO_UPLOAD` in `eas.json`.
  To turn it on, add a Sentry auth token to EAS as `SENTRY_AUTH_TOKEN`, then remove that line.
- **Environment.** `<EAS channel>-<ios|android>`. The main app reads iPhone and Android apart from it.

## Purchase buttons (launch Phase 4)
- **The spec:** `claude/LAUNCH_PHASE4_SPEC.md`. **What was built:** `docs/LAUNCH_PHASE4.md`. Both are in EmbraceMacro.
- **`src/shell/purchases.ts`.** Every purchase button, in the shell or a module, asks `usePurchaseAction(kind)` and
  opens the checkout with `openCheckout(url, action)`. On `hide` it shows nothing and says nothing about buying
  elsewhere. Kinds: `membership`, `image_credits` (digital), `supplements`, `lab_kits`, `telehealth`, `shop_other`.
- **Fail closed.** Until `/me/purchase-rules` answers, digital products are hidden and the rest open in the browser.
- **No buttons yet.** The run and MSK modules have none. A module that adds one uses this helper (ask Rob first: it's
  a shell service).

## Phone notifications (Dec 17 2026, with Neighborhood NC3)
- **`src/shell/push.ts`.** The member turns them on in Settings › Notifications; the phone asks, then the Expo push
  token goes to `POST /companion/devices`. On sign-in a phone that already allowed them registers again; sign-out drops
  it. Tapping one opens `data.open` (a path on the main app only).
- **The server decides the words** (EmbraceMacro `services/pushService.mjs`). Health types only ever say "You have a
  new update in EmbraceHealthAI". Which types reach the phone: the main app's Notifications page (Phone switches).
- **The build.** `expo-notifications` is native: version 1.3.0 needs a new build. In older builds `push.ts` does
  nothing. iPhone: answer yes when `eas build` offers to set up push notifications. Android: needs
  `google-services.json` at the project root and the Firebase key on expo.dev; until then Android builds without push.

## Road Life parked mode (Dec 17 2026, with Neighborhood NC6)
- **What it is.** `https://go.embracehealth.ai/roadlife` opens `src/shell/ParkedMode.tsx` (Home has a row). The driver
  ticks "parked in a safe place", the accelerometer must see no movement for 5 minutes (`src/shell/parked.ts`, pure),
  then `POST /worklife/state` with `source: companion`. Sustained movement sends `unknown`. Decision D10.
- **Foreground only.** No background sensing and no GPS. Nothing about movement is stored or sent but the state.
- **No new build.** `expo-sensors` is already in the build, so it arrives as an update.
- **The server holds pushes** for a Road Life driver who isn't parked (EmbraceMacro `neighborhoodNc6.pushHold`).

## Health data: Apple Health / Health Connect (U8, Dec 17 2026)
- **What it is.** Settings › Health data, or `https://go.embracehealth.ai/health-data` (`src/app/health-data.tsx`). The member
  turns it on; the phone asks; then on each open (at most every 6 hours) and on "Sync now", `src/shell/healthStore.ts`
  reads blood pressure, glucose, blood oxygen, heart rate and water (Hydration page) since the last sync (first time: 30 days) and sends them to
  `POST /trackers/device-readings`. They land in Symptoms & Trackers as "device reported" with the source app.
- **Read only.** Nothing is ever written to Apple Health or Health Connect. Heart rate: the last reading of each hour only.
- **CGM never.** Glucose from a continuous monitor (Dexcom, Libre, Medtronic, Eversense…, matched by the source app's
  bundle id or package) is sent with `cgm: true` and the server skips it. CGM only through an approved partner.
- **Libraries.** iPhone `@kingstinct/react-native-healthkit` 16.2.0 on `react-native-nitro-modules` 0.37.2 (the SDK 58
  version). Not `react-native-health`: it uses the old bridge, and the iPhone build failed on React Native 0.88
  (Dec 17). Android `react-native-health-connect` 5.2.0 (6.0.0 needs React Native 0.89). Health
  Connect needs `minSdkVersion` 26 (`expo-build-properties`) and the four `android.permission.health.READ_*` permissions.
- **The build.** Native: part of the 1.3.0 build (with phone notifications). In older builds the screen says "update".
  iPhone: the HealthKit capability is added to the App ID automatically by `eas build`. Google Play: Health Connect read
  permissions need the Health apps declaration in Play Console before release.
- **Not verified here.** Never run on a phone. The first build on Expo's servers is the test.

## Rules
- Commit and push straight to `main`.
- `npm run typecheck` must pass before every push. It enforces zero unused declarations.
- `npm run check:hrv` must pass before a push that touches `src/shell/hrv.ts`.
- Brand in anything members see: **EmbraceHealthAI** (never "EmbraceHealth" or "Embrace Health").
  The app is "EmbraceHealthAI Companion".
- Add packages with the versions in `node_modules/expo/bundledNativeModules.json` when they're
  listed there. `npx expo install` can't reach Expo's servers from Claude's workspace.
- Never put a sign-in token in a URL. Never store one outside `expo-secure-store`.
- Secrets are EAS environment variables, never committed.

## React's compiler
The app is built with React's compiler (`experiments.reactCompiler` in `app.config.js`). It keeps
the answer of anything worked out from values that have not changed. So everything a screen shows
must come from a value React can see change: a prop, state, or what a hook hands back. Three bugs
came from this in November 2026 (an upload stuck on "Saving…", live numbers that froze, a greeting
that never changed).
- **A store hook hands back its snapshot, or works its answer out from it.** `useUpload` in
  `src/shell/uploads.ts` is the pattern: the change count from `useSyncExternalStore` is passed
  into the read. A hook that calls `useSyncExternalStore` and then reads storage or a module
  variable on its own keeps its first answer.
- **Never change an object after a screen has been given it.** Make a new one
  (`{ ...old, name }`). A screen keeps what it worked out from an object that is still the same
  object.
- **Read the clock, storage and files into state** (`useState` with an effect, or a store), never
  while a screen is being drawn.
- **`'use no memo'`** as the first line of a file or a function turns the compiler off there. Use
  it for a screen that has to read a live object every time it is drawn (the run module's
  dashboards read the tracker this way), and say why in a comment.

## Look: light and dark
The app has a light and a dark theme (`src/shell/theme.ts`). The member picks Automatic, Light or
Dark in Settings.
- **Shell screens:** use `useTheme()` for colours and `themed((t) => StyleSheet.create(...))` for
  style sheets. Use the shared pieces in `src/shell/ui.tsx`: Screen, Card, GradientCard, Button,
  ListRow, Segmented, Hero, Stat.
- **Run module live screen:** read colours from `ink`, and make style sheets with
  `runStyles(() => StyleSheet.create(...))` (both in `src/modules/run/parts.tsx`). `<RunThemed>`
  keeps them current.
- **Never hard-code a colour.** Every colour comes from the theme, except white text on a vivid
  fill, which stays white in both themes.
- **Names and headlines** use `font.headline` (Outfit ExtraBold) and smaller titles `font.title`
  (Outfit Bold). Rob chose Outfit, upright, on Nov 30, 2026: no slanted type for headlines.
  Every Outfit weight is loaded, `font.thin` to `font.black`, for anything else.
- **Numbers** use `font.display` (Barlow Condensed ExtraBold, upright), which keeps digits narrow.
  So do the words read at a glance beside them on the live dashboard (phase names, Pause, Stop).
  The slanted cut is gone and isn't loaded.
- **Never combine a `font.*` name with `fontWeight` or `fontStyle`.** Each weight is its own font
  file; the weight is in the name.
