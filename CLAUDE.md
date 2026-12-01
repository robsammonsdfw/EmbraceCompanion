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
| `src/app/`, `src/shell/`, `app.config.js`, `eas.json`, `go-site/` | Main app (EmbraceMacro) session |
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
  (`expo-build-properties`) and `plugins/withSencyPods.js`.
- **The key.** EAS environment variable `EXPO_PUBLIC_SENCY_AUTH_KEY`, set for every environment
  (development, preview, production). Without it the screen says "Not set up yet".
- **Older builds.** A build made before the SDK was added shows "Update the Companion app" on that
  screen. Everything else in it works as before.
- **Not verified here.** Claude's workspace can't run an iPhone or Android build, and Sency's own
  demo app runs this package on React Native's old architecture, which this app doesn't have. The
  first build on Expo's servers is the test.

## Rules
- Commit and push straight to `main`.
- `npm run typecheck` must pass before every push. It enforces zero unused declarations.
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
