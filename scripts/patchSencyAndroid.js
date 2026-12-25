// Adds a class that Sency's Android SDK is missing (Advanced MSK Health,
// src/modules/msk). Runs by itself after every package install ("postinstall"
// in package.json).
//
// Sency's React Native bridge (2.4.4) doesn't answer every call their Android
// SDK makes during a workout, and relies on the SDK's own "do nothing" answers
// for the rest. Those live in a class that isn't in the SDK as published, so the
// Android release build stopped (Dec 24, 2026) with:
//   R8: Missing class com.sency.smkitui.listener.SMKitUIWorkoutListener$DefaultImpls
// Telling R8 to ignore it would build, but the app would then crash when the
// "continue the workout?" prompt appears. So this adds the class: each call does
// nothing, which is what the bridge expects.
//
// Why not a config plugin: Expo's servers install the packages again after the
// plugins have run, which erases anything a plugin wrote in node_modules.
//
// Android only; the iPhone build doesn't read this file. From 2.4.5 Sency's
// bridge answers these calls itself, so on any other version this does nothing:
// remove it, and "postinstall", when upgrading.

const fs = require('fs');
const path = require('path');

const NEEDED_FOR = '2.4.4';
const CLASS = 'SMKitUIWorkoutListener$DefaultImpls';

const JAVA = `package com.sency.smkitui.listener;

// Written by the Companion's scripts/patchSencyAndroid.js. Don't edit it here.
public final class ${CLASS} {
  private ${CLASS}() {}

  public static void workoutPreparationDidFinish(SMKitUIWorkoutListener listener) {}

  public static void workoutPreparationDidCancel(SMKitUIWorkoutListener listener) {}

  public static void workoutContinuationPromptDidAppear(SMKitUIWorkoutListener listener) {}

  public static void workoutContinuationUserDidChoose(SMKitUIWorkoutListener listener, boolean continueWorkout) {}
}
`;

const pkg = path.join(__dirname, '..', 'node_modules', '@sency', 'react-native-smkit-ui');
const { version } = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
if (version === NEEDED_FOR) {
  const dir = path.join(pkg, 'android', 'src', 'main', 'java', 'com', 'sency', 'smkitui', 'listener');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${CLASS}.java`), JAVA);
  console.log(`Sency Android fix added (${CLASS}).`);
} else {
  console.log(`Sency Android fix skipped: it is for ${NEEDED_FOR}, and ${version} is installed.`);
}
