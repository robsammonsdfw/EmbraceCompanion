// Speaking with the screen locked (spoken splits and cues). The audio session
// keeps playing in the background (UIBackgroundModes audio, from the expo-audio
// plugin in app.config.js) and lowers the member's music while speaking.

import { setAudioModeAsync } from 'expo-audio';
import { AudioManager } from 'react-native-audio-api';
import * as Speech from 'expo-speech';

let prepared: Promise<void> | null = null;

/** Call when an activity starts. Safe to call again. */
export const prepareAudio = () => {
  if (!prepared) {
    prepared = setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'duckOthers',
    }).catch(() => { prepared = null; });
  }
  return prepared;
};

/**
 * Puts the Companion's audio setup back after something else changed it (the
 * microphone in micListen.ts), so speech keeps playing locked and lowers music.
 */
export const restoreAudio = async () => {
  prepared = null;
  // The microphone (micListen.ts, the Snoring Tracker) sets iPhone's "measurement" mode,
  // which makes everything played afterwards very quiet. expo-audio below changes the
  // category but never the mode, so put the mode back to normal first.
  try {
    // Mixing, and switched off again straight away, so the member's music isn't lowered.
    AudioManager.setSystemOptions({ ios: { category: 'playback', mode: 'default', options: ['mixWithOthers'] } });
    await AudioManager.setAudioSessionActivity(true);
    await AudioManager.setAudioSessionActivity(false);
  } catch { /* nothing to undo */ }
  await prepareAudio();
};

/** Speaks with the phone's own voice. */
export const speak = async (text: string, opts: { rate?: number; language?: string } = {}) => {
  await prepareAudio();
  Speech.speak(text, { rate: opts.rate ?? 1.0, language: opts.language ?? 'en-US' });
};

export const stopSpeaking = () => Speech.stop();
