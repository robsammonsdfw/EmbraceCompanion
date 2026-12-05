// ============================================================================
// Purchase buttons by storefront (launch readiness Phase 4,
// LAUNCH_PHASE4_SPEC.md §2 in EmbraceMacro's claude/ folder)
//
// Apple and Google take a share of digital sales made inside a phone app, and
// their rules on linking out differ by country. So any purchase button in the
// Companion (the shell's or a module's) asks one question, by product kind:
//
//   show      a normal button to our checkout
//   link_out  the button opens our web checkout in the phone's browser
//   hide      no button, and no words about buying somewhere else
//
// The Companion has no checkout of its own, so show and link_out both open
// the checkout in the phone's browser; the difference matters for wording
// only. Rob sets the answers in Super Admin › Purchase rules; the app asks
// /me/purchase-rules and keeps the answer 10 minutes.
//
// FAIL CLOSED: until the answer arrives, signed out, or when it can't be
// read, digital products are hidden and the rest link out.
//
// No purchase button exists in the Companion today (the run and MSK modules
// have none). A module that adds one uses this helper:
//
//   const action = usePurchaseAction('supplements');
//   if (action === 'hide') return null;
//   <Button title="Order" onPress={() => openCheckout(url, action)} />
// ============================================================================

import * as Linking from 'expo-linking';
import { Platform } from 'react-native';
import { useEffect, useSyncExternalStore } from 'react';
import { mainApi } from './api';
import { currentToken } from './auth';

export type ProductClass = 'membership' | 'image_credits' | 'supplements' | 'lab_kits' | 'telehealth' | 'shop_other';
export type PurchaseAction = 'show' | 'link_out' | 'hide';
type Rules = Partial<Record<ProductClass, PurchaseAction>>;

const DIGITAL: ReadonlySet<ProductClass> = new Set(['membership', 'image_credits']);
const TTL_MS = 10 * 60 * 1000;
const platform = Platform.OS === 'ios' ? 'ios' : 'android';

const isAction = (v: unknown): v is PurchaseAction => v === 'show' || v === 'link_out' || v === 'hide';
const fallback = (cls: ProductClass): PurchaseAction => (DIGITAL.has(cls) ? 'hide' : 'link_out');

// A new object each time it changes (React's compiler: never change one in place).
type State = { at: number; token: string | null; rules: Rules | null };
let state: State = { at: 0, token: null, rules: null };
let loading = false;
const listeners = new Set<() => void>();
const set = (next: State) => {
  state = next;
  listeners.forEach((l) => l());
};

/** Ask the server when the answer is missing, older than 10 minutes, or for another sign-in. */
const refresh = () => {
  const token = currentToken();
  if (!token) {
    if (state.rules) set({ at: 0, token: null, rules: null });
    return;
  }
  if (loading || (state.token === token && Date.now() - state.at < TTL_MS)) return;
  loading = true;
  mainApi<{ rules?: Record<string, unknown> }>(`/me/purchase-rules?platform=${platform}`)
    .then((r) => {
      const rules: Rules = {};
      for (const [k, v] of Object.entries(r?.rules ?? {})) if (isAction(v)) rules[k as ProductClass] = v;
      set({ at: Date.now(), token, rules });
    })
    // Unreadable: keep the fail-closed answer, and try again in 10 minutes.
    .catch(() => set({ at: Date.now(), token, rules: state.token === token ? state.rules : null }))
    .finally(() => {
      loading = false;
    });
};

const answer = (rules: Rules | null, cls: ProductClass): PurchaseAction => {
  const v = rules?.[cls];
  return isAction(v) ? v : fallback(cls);
};

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = () => state;

/** The answer for one kind of product, kept current. */
export const usePurchaseAction = (cls: ProductClass): PurchaseAction => {
  const s = useSyncExternalStore(subscribe, snapshot, snapshot);
  useEffect(() => {
    refresh();
  }, []);
  return answer(s.rules, cls);
};

/** Open our checkout in the phone's browser, unless the rule hides it. */
export const openCheckout = (url: string, action: PurchaseAction) => {
  if (!url || action === 'hide') return;
  void Linking.openURL(url).catch(() => undefined);
};
