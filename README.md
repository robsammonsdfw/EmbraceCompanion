# EmbraceHealthAI Companion

**What it is.** The EmbraceHealthAI phone app for iPhone and Android (React Native, Expo SDK 58).
The web apps open it with `https://go.embracehealth.ai/...` links.

**What it does:**
- **iStride's live activity dashboard.** Runs, rides and walks, tracking with the screen locked.
- **Phone alerts** for all three apps.
- **Advanced MSK Health.** Sency's guided movement checks with the camera (`/msk`).
- **HRV check.** One minute with a fingertip over the camera gives HRV and resting heart rate, for
  members with no watch (`/hrv`).

The body scanner comes in a later version.

**Docs**
- The plan: `COMPANION_APP_PLAN.md`, in the EmbraceMacro repo (`docs/`) and the EmbraceMainApp Project.
- Rules for working here: `CLAUDE.md`.

## Where things are
```
src/app/            screens; the path matches the go link (/run/start, /run/live)
src/shell/          sign-in (auth, linkSignIn, SignIn), API calls (api: mainApi, istride),
                    uploads queue, location tracking, speech, steps, ActivityMap,
                    PermissionCard, permissions, storage, links, UI pieces,
                    Runcam's camera, clip export and drawing page (RUNCAM_SHELL.md),
                    the HRV check (HrvCheck, hrv; CLAUDE.md has the details)
src/modules/run/    iStride's dashboard (Phase 3). For now, the Proof 2 test screen
src/modules/msk/    Advanced MSK Health: Sency's movement checks (CLAUDE.md has the details)
scripts/            checks run with Node alone (npm run check:hrv)
go-site/            go.embracehealth.ai: the "Get the Companion app" page (Amplify)
app.config.js       app name, ids, permissions, links
eas.json            build profiles: development, preview (testers), production
```

## Current state: Phase 0 test build
- **Home.** Run and Ride tests, and the last link that opened the app.
- **Proof 1: links.** `go.embracehealth.ai` links open the app. This needs the well-known files,
  The iPhone file is up (Team 85GPQ25KC4); the Android one waits for the first Android build.
- **Proof 2: tracking.** `/run/start` tracks with the screen locked. It shows points, distance and
  the longest gap between points. A test cut off by a kill can be resumed or finished.

## Commands
```
npm install
npm run typecheck
npx eas-cli@latest build --profile development --platform all
```
