// ============================================================================
// Road Life parked mode (EmbraceMacro docs/NEIGHBORHOOD_NC6.md, decision D10).
//
//   https://go.embracehealth.ai/roadlife   opens this screen
//
// A driver's offers, tips and phone notifications wait until they're parked.
//   1. The member ticks "I'm parked in a safe place with the engine off".
//   2. The screen watches the accelerometer (no GPS). After 5 minutes with no
//      movement it tells the server: POST /worklife/state {state: parked,
//      source: companion, confirmSafe, stillMinutes}. Waiting alerts arrive.
//   3. Sustained movement after that tells the server "unknown", so alerts wait
//      again. Leaving the screen stops the check; the server ends parked by
//      itself after 2 hours.
// Works only while this screen is open (no background sensing). Nothing about
// movement is stored or sent except the state.
// ============================================================================

import { Accelerometer } from 'expo-sensors';
import { useEffect, useState } from 'react';

import { HttpError, mainApi } from './api';
import { startStillness, step, stillMinutes, STILL_MINUTES, type Stillness } from './parked';
import { Body, Button, Card, Hero, Label, Screen, Title } from './ui';

type Phase = 'ask' | 'watching' | 'parked' | 'moved';

export const ParkedMode = () => {
  const [safe, setSafe] = useState(false);
  const [phase, setPhase] = useState<Phase>('ask');
  const [still, setStill] = useState<Stillness | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Sample 5 times a second while watching or parked.
  useEffect(() => {
    if (phase !== 'watching' && phase !== 'parked') return;
    Accelerometer.setUpdateInterval(200);
    const sub = Accelerometer.addListener((a) => setStill((s) => step(s ?? startStillness(Date.now()), a, Date.now())));
    const tick = setInterval(() => setClock(Date.now()), 1000);
    return () => { sub.remove(); clearInterval(tick); };
  }, [phase]);

  const report = async (state: 'parked' | 'unknown' | 'driving', minutes = 0) => {
    setBusy(true);
    try {
      const r = await mainApi<{ state: string; delivered: number; note: string }>('/worklife/state', { method: 'POST', body: { state, source: 'companion', confirmSafe: state === 'parked', stillMinutes: minutes } });
      setMsg(r.note);
      return r.state;
    } catch (e) {
      setMsg(e instanceof HttpError && e.status === 403 ? 'Road Life isn’t switched on for your account yet.' : 'Couldn’t reach EmbraceHealthAI. Try again.');
      return null;
    } finally { setBusy(false); }
  };

  // Watching → parked after 5 still minutes; parked → moved on sustained movement; movement while watching restarts.
  const minutes = still ? stillMinutes(still, clock) : 0;
  useEffect(() => {
    if (phase === 'watching' && minutes >= STILL_MINUTES) {
      setPhase('parked');
      void report('parked', minutes).then((st) => { if (st !== 'parked') setPhase('ask'); });
    } else if (phase === 'parked' && still?.moving) {
      setPhase('moved');
      void report('unknown');
    }
  }, [phase, minutes, still?.moving]); // eslint-disable-line react-hooks/exhaustive-deps

  const left = Math.max(0, STILL_MINUTES - minutes);
  return (
    <Screen>
      <Title>Parked mode</Title>
      <Body muted>Offers, tips and notifications wait until you’re parked. Never use your phone while driving.</Body>
      {phase === 'ask' && (
        <Card>
          <Button kind={safe ? 'primary' : 'secondary'} icon={safe ? 'checkbox-outline' : 'square-outline'} title="I’m parked in a safe place with the engine off" onPress={() => setSafe((v) => !v)} />
          <Button title="Start" disabled={!safe} onPress={() => { setStill(startStillness(Date.now())); setClock(Date.now()); setPhase('watching'); setMsg(null); }} />
        </Card>
      )}
      {phase === 'watching' && (
        <Card>
          <Label>Checking the truck is still</Label>
          <Hero>{still?.stillSince == null ? 'Moving' : `${left} min`}</Hero>
          <Body muted>Keep the phone in the cab. If the truck moves, the 5 minutes start again.</Body>
          <Button kind="secondary" title="Cancel" onPress={() => setPhase('ask')} />
        </Card>
      )}
      {phase === 'parked' && (
        <Card>
          <Label>Parked</Label>
          <Body>{msg || 'Waiting alerts are on their way.'}</Body>
          <Button kind="secondary" busy={busy} title="I’m driving again" onPress={() => { setPhase('ask'); setSafe(false); void report('driving'); }} />
        </Card>
      )}
      {phase === 'moved' && (
        <Card>
          <Label>Moving</Label>
          <Body>The phone felt the truck move, so alerts wait again.</Body>
          <Button title="Parked again" onPress={() => { setSafe(false); setPhase('ask'); }} />
        </Card>
      )}
      {msg && phase === 'ask' && <Body muted>{msg}</Body>}
      <Body muted>Only works while this screen is open. Nothing about your movement is saved.</Body>
    </Screen>
  );
};
