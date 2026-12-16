// ============================================================================
// The factor / remedy grid: /snoring/pick?kind=factor|remedy&night=tonight|<id>
// "tonight" changes tonight's plan; a night id changes that night.
// ============================================================================

import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Body, Button, Screen, Title } from '@/shell/ui';

import { getNight, updateNight } from './nights';
import { optionsFrom, useCustomOptions, type Kind } from './options';
import { OptionGrid } from './parts';
import { usePlan } from './useSnoring';

export function PickerScreen() {
  const { kind: k, night: target } = useLocalSearchParams<{ kind?: string; night?: string }>();
  const kind: Kind = k === 'factor' ? 'factor' : 'remedy';
  const tonight = !target || target === 'tonight';
  const [plan, update] = usePlan();
  const { saved, add } = useCustomOptions();
  const [initial] = useState<string[]>(() => {
    if (tonight) return kind === 'factor' ? plan.factors : plan.remedies;
    const n = getNight(String(target));
    return n ? (kind === 'factor' ? n.factors : n.remedies) : [];
  });
  const [selected, setSelected] = useState<string[]>(initial);
  const [error, setError] = useState<string | null>(null);
  const toggle = (key: string) => setSelected((xs) => (xs.includes(key) ? xs.filter((x) => x !== key) : [...xs, key]));
  const confirm = () => {
    if (tonight) update(kind === 'factor' ? { factors: selected } : { remedies: selected });
    else updateNight(String(target), kind === 'factor' ? { factors: selected } : { remedies: selected });
    router.back();
  };
  return (
    <Screen>
      <Title>{kind === 'factor' ? 'What was different?' : 'What are you trying?'}</Title>
      <Body muted>{kind === 'factor'
        ? `Choose anything that might change your snoring ${tonight ? 'tonight' : 'that night'}. Insights shows which ones matter for you.`
        : `Choose what you’re using ${tonight ? 'tonight' : 'that night'}. Trends compares nights with and without each one.`}</Body>
      <OptionGrid options={optionsFrom(saved, kind)} selected={selected} onToggle={toggle}
        onCreate={async (label) => {
          setError(null);
          try { const key = await add(kind, label); if (key) setSelected((xs) => [...xs, key]); }
          catch (e) { setError((e as Error).message || 'Couldn’t add it. Check your signal.'); }
        }} />
      {error && <Body muted>{error}</Body>}
      <View style={{ gap: 8 }}>
        <Button title={selected.length ? `Confirm ${selected.length}` : 'Confirm none'} onPress={confirm} />
        <Button kind="ghost" title="Cancel" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
