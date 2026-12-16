// ============================================================================
// /snoring/report?id=… — one night, opened from the live screen or a link.
// ============================================================================

import { router, useLocalSearchParams } from 'expo-router';

import { Body, Button, Card, Screen } from '@/shell/ui';

import { NightView } from './NightView';
import { useNight } from './nights';

export function SnoringReport() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const night = useNight(typeof id === 'string' ? id : null);
  if (!night) return <Screen><Card><Body>That night isn’t on this phone any more.</Body><Button title="Back" onPress={() => router.replace('/snoring')} /></Card></Screen>;
  return <Screen><NightView night={night} /></Screen>;
}
