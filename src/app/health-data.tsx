// Settings › Health data (U8): read blood pressure, glucose, blood oxygen and heart
// rate from Apple Health or Health Connect into EmbraceHealthAI's Symptoms & Trackers.
// Opened from Settings, or from https://go.embracehealth.ai/health-data. All the work
// is in src/shell/healthStore.ts.

import * as Linking from 'expo-linking';
import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { useSession } from '@/shell/auth';
import {
  healthAvailable, healthOn, healthStoreName, lastHealthSync, openHealthSettings, serverStatus, syncHealth, turnOffHealth, turnOnHealth,
  type SyncResult,
} from '@/shell/healthStore';
import { useTheme } from '@/shell/theme';
import { Body, Button, Card, Label, ListRow, Screen, Title } from '@/shell/ui';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet');

const resultLine = (r: SyncResult) => {
  const parts = [`${r.saved} new reading${r.saved === 1 ? '' : 's'} saved`];
  if (r.duplicate) parts.push(`${r.duplicate} already there`);
  if (r.skipped.cgm) parts.push(`${r.skipped.cgm} continuous glucose (CGM) reading${r.skipped.cgm === 1 ? '' : 's'} left out`);
  if (r.skipped.not_live) parts.push(`${r.skipped.not_live} for a tracker that isn’t open yet`);
  return `${parts.join(', ')}.`;
};

export default function HealthData() {
  const t = useTheme();
  const session = useSession();
  const memberId = session ? session.member.id : 0;
  const available = healthAvailable();
  const [on, setOn] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  const [server, setServer] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!memberId) return;
    setOn(healthOn(memberId));
    setLast(lastHealthSync(memberId));
  }, [memberId]);

  useEffect(() => {
    refresh();
    serverStatus().then((s) => setServer(s.on)).catch(() => setServer(null));
  }, [refresh]);

  const sync = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await syncHealth(memberId);
      setMessage(r ? resultLine(r) : 'Nothing to send right now.');
    } catch {
      setMessage('Couldn’t send just now. It tries again next time you open the Companion.');
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const turnOn = async () => {
    setBusy(true);
    setMessage(null);
    const r = await turnOnHealth(memberId).catch(() => 'denied' as const);
    setBusy(false);
    refresh();
    if (r === 'on') await sync();
    else if (r === 'denied') setMessage(Platform.OS === 'ios'
      ? 'Apple Health didn’t give access. Open the Health app › your picture › Apps › EmbraceHealthAI Companion, and turn the readings on.'
      : 'Health Connect didn’t give access, or it isn’t installed. Open Health Connect and allow the Companion to read these readings.');
  };

  const turnOff = () => {
    turnOffHealth(memberId);
    refresh();
    setMessage(`The Companion has stopped sending readings. What’s already in EmbraceHealthAI stays there. To take away access completely, use ${healthStoreName}’s own settings.`);
  };

  if (!available) {
    return (
      <Screen>
        <Title>Health data</Title>
        <Card><Body>This needs the newest version of the EmbraceHealthAI Companion. Update it from the App Store or Google Play, then come back here.</Body></Card>
      </Screen>
    );
  }

  return (
    <Screen>
      <Title>Health data</Title>
      <Body>
        Bring your blood pressure, glucose, blood oxygen, heart rate and water from {healthStoreName} into EmbraceHealthAI’s Symptoms & Trackers and Hydration.
        They’re marked “from a device”, with the app they came from.
      </Body>

      {server === false && (
        <Card tone="orange"><Body>EmbraceHealthAI hasn’t switched this on for your account yet. You can turn it on here; readings start arriving once it’s ready.</Body></Card>
      )}

      <Card style={{ paddingVertical: 4 }}>
        <ListRow icon="heart-circle-outline" tint={t.rose} title={`Read from ${healthStoreName}`}
          sub={on ? 'On. New readings are sent when you open the Companion.' : 'Off'} value={on ? 'On' : 'Turn on'}
          onPress={busy ? undefined : on ? turnOff : () => void turnOn()} />
        <ListRow icon="time-outline" title="Last sent" value={when(last)} last />
      </Card>

      {on && <Button icon="sync-outline" title={busy ? 'Sending…' : 'Sync now'} onPress={busy ? () => undefined : () => void sync()} />}
      {message && <Card><Body>{message}</Body></Card>}
      {Platform.OS === 'android' && <Button kind="secondary" icon="settings-outline" title="Open Health Connect" onPress={openHealthSettings} />}
      {Platform.OS === 'ios' && <Button kind="secondary" icon="settings-outline" title="Open Settings" onPress={() => Linking.openSettings()} />}

      <Label>Good to know</Label>
      <Card>
        <Body muted style={{ fontSize: 13 }}>
          • Read only: nothing is ever written to {healthStoreName}.{'\n'}
          • Heart rate: one reading per hour, the last one in that hour.{'\n'}
          • Continuous glucose monitors (CGM) aren’t brought in this way.{'\n'}
          • The first time, the last 30 days come across.{'\n'}
          • These readings are for your own tracking, not a diagnosis.
        </Body>
      </Card>
    </Screen>
  );
}
