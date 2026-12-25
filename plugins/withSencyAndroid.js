// Lets the Android release build finish with Sency's SDK (Advanced MSK Health,
// src/modules/msk).
//
// Sency's React Native bridge (2.4.4) doesn't answer every call their Android
// SDK makes during a workout, and relies on the SDK's own "do nothing" answers
// for the rest. Those live in a class that isn't in the SDK as published, so the
// first Android build stopped (Dec 24, 2026) with:
//   R8: Missing class com.sency.smkitui.listener.SMKitUIWorkoutListener$DefaultImpls
// Telling R8 to ignore it would build, but the app would then crash when the
// "continue the workout?" prompt appears. So this adds the class: each call does
// nothing, which is what the bridge expects.
//
// Android only; the iPhone build is not touched.
//
// Remove it with @sency/react-native-smkit-ui 2.4.5 or newer: its bridge answers
// these calls itself. The version check below stops the build as a reminder.

const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const NEEDED_FOR = '2.4.4';
const CLASS = 'SMKitUIWorkoutListener$DefaultImpls';

const JAVA = `package com.sency.smkitui.listener;

// Written by plugins/withSencyAndroid.js. Don't edit it here.
public final class ${CLASS} {
  private ${CLASS}() {}

  public static void workoutPreparationDidFinish(SMKitUIWorkoutListener listener) {}

  public static void workoutPreparationDidCancel(SMKitUIWorkoutListener listener) {}

  public static void workoutContinuationPromptDidAppear(SMKitUIWorkoutListener listener) {}

  public static void workoutContinuationUserDidChoose(SMKitUIWorkoutListener listener, boolean continueWorkout) {}
}
`;

module.exports = function withSencyAndroid(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      // Into Sency's own Android library, because only that one can see the SDK.
      const pkg = path.join(cfg.modRequest.projectRoot, 'node_modules', '@sency', 'react-native-smkit-ui');
      const { version } = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
      if (version !== NEEDED_FOR) {
        throw new Error(
          `plugins/withSencyAndroid.js was written for @sency/react-native-smkit-ui ${NEEDED_FOR}, and ${version} is installed. ` +
            'From 2.4.5 it is not needed: remove it from app.config.js.',
        );
      }
      const dir = path.join(pkg, 'android', 'src', 'main', 'java', 'com', 'sency', 'smkitui', 'listener');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${CLASS}.java`), JAVA);
      return cfg;
    },
  ]);
};
