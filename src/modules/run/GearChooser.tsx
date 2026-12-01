// ============================================================================
// Gear on the start screen: the shoes (or bike), a ride's cycling shoes and
// the kit for the activity about to start, each one tap to change.
//
// What is shown first is what would be saved anyway: the gear picked on
// iStride's setup screen, else the member's default (their default for the
// kind of race on today's Schedule, else for the sport). Only what the member
// changes here is sent as a choice; the rest is left to iStride, as before.
//
// Without the list (no signal, or an iStride that can't give it yet) the gear
// from iStride's setup is shown as words and nothing can be changed.
// ============================================================================

import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { font, themed, useTheme } from '@/shell/theme';
import { Body, Ionicons, Label } from '@/shell/ui';

import type { RunMode } from './calc/types';
import { fetchActivityGear, type ActivityGear, type GearOption } from './gear';
import type { RunSetup } from './setup';

type Gear = RunSetup['gear'];
type Names = RunSetup['gear_names'];
type Which = 'gear' | 'ride_shoes' | 'kit';

export const GearChooser: React.FC<{
  mode: RunMode;
  /** What is chosen so far: from iStride's setup, with the member's changes here. */
  gear: Gear;
  names: Names;
  onChange: (gear: Gear, names: Names) => void;
}> = ({ mode, gear, names, onChange }) => {
  const st = useStyles();
  const t = useTheme();
  const [list, setList] = useState<ActivityGear | null>(null);
  const [open, setOpen] = useState<Which | null>(null);

  useEffect(() => {
    let on = true;
    setList(null);
    setOpen(null);
    void fetchActivityGear(mode).then((l) => { if (on) setList(l); });
    return () => { on = false; };
  }, [mode]);

  // No list: the words from iStride's setup, as before.
  if (!list) {
    if (!names.gear && !names.ride_shoes && !names.kit) return null;
    return (
      <View style={st.rows}>
        <Label>Gear</Label>
        {names.gear && <Body>Gear: {names.gear}</Body>}
        {names.ride_shoes && <Body>Cycling shoes: {names.ride_shoes}</Body>}
        {names.kit && <Body>Wearing: {names.kit}</Body>}
      </View>
    );
  }

  const ride = list.slot === 'bike';
  // A key left out of `gear` means "iStride's default": show that one.
  const current = {
    gear: gear.gear_id !== undefined ? gear.gear_id : list.defaults.gear_id,
    ride_shoes: gear.ride_shoe_id !== undefined ? gear.ride_shoe_id : list.defaults.ride_shoe_id,
    kit: gear.kit_id !== undefined ? gear.kit_id : list.defaults.kit_id,
  };
  const rows: { which: Which; title: string; options: GearOption[]; none: string }[] = [
    { which: 'gear' as const, title: ride ? 'Bike' : 'Shoes', options: list.gear, none: 'None, don’t count it' },
    ...(ride ? [{ which: 'ride_shoes' as const, title: 'Cycling shoes', options: list.ride_shoes, none: 'None' }] : []),
    { which: 'kit' as const, title: 'Wearing', options: list.kits, none: 'No kit' },
  ].filter((r) => r.options.length > 0);
  if (!rows.length) return null;

  const nameOf = (r: (typeof rows)[number]) => {
    const id = current[r.which];
    if (id === null) return r.none;
    // Gear picked on iStride that isn't in the list (retired since): its name from the setup.
    return r.options.find((o) => o.id === id)?.name ?? names[r.which] ?? r.title;
  };
  const pick = (r: (typeof rows)[number], id: number | null) => {
    const name = id === null ? null : r.options.find((o) => o.id === id)?.name ?? null;
    if (r.which === 'gear') onChange({ ...gear, gear_id: id }, { ...names, gear: name });
    else if (r.which === 'ride_shoes') onChange({ ...gear, ride_shoe_id: id }, { ...names, ride_shoes: name });
    else {
      // A different kit: the pieces ticked on iStride belonged to the old one.
      const { worn_ids: _old, ...rest } = gear;
      void _old;
      onChange({ ...rest, kit_id: id }, { ...names, kit: name });
    }
    setOpen(null);
  };

  return (
    <View style={st.rows}>
      <Label>Gear</Label>
      {list.event_label && <Body muted style={st.note}>A {list.event_label} is on your Schedule today, so your gear for it is picked.</Body>}
      {rows.map((r) => {
        const isOpen = open === r.which;
        const chosen = current[r.which];
        return (
          <View key={r.which}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${r.title}: ${nameOf(r)}. Change`} accessibilityState={{ expanded: isOpen }}
              onPress={() => setOpen(isOpen ? null : r.which)} style={({ pressed }) => [st.row, pressed && { opacity: 0.7 }]}>
              <Text style={st.rowTitle}>{r.title}</Text>
              <Text style={st.rowValue} numberOfLines={1}>{nameOf(r)}</Text>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={t.faint} />
            </Pressable>
            {isOpen && (
              <View style={st.options}>
                {[...r.options, { id: -1, name: r.none }].map((o) => {
                  const id = o.id === -1 ? null : o.id;
                  const on = chosen === id;
                  return (
                    <Pressable key={o.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => pick(r, id)}
                      style={({ pressed }) => [st.option, pressed && { opacity: 0.7 }]}>
                      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? t.accent : t.faint} />
                      <Text style={[st.optionText, on && { color: t.text }]} numberOfLines={1}>{o.name}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
};

const useStyles = themed((t) => StyleSheet.create({
  rows: { gap: 2, marginTop: 4 },
  note: { fontSize: 13, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line },
  rowTitle: { color: t.faint, fontFamily: font.title, fontSize: 14, width: 104 },
  rowValue: { flex: 1, color: t.text, fontFamily: font.title, fontSize: 16, textAlign: 'right' },
  options: { backgroundColor: t.sunken, borderRadius: 16, paddingVertical: 4, paddingHorizontal: 12, marginVertical: 6 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 },
  optionText: { flex: 1, color: t.faint, fontFamily: font.title, fontSize: 15 },
}));
