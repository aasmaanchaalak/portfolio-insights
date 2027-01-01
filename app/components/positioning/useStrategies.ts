'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { DEFAULT_STRATEGIES, Strategy } from '../../../types/positioning';

// Strategy buckets, shared by every chip, filter and form: loaded once per page
// load, and replaced when an admin saves a new list.

let strategies: Strategy[] = DEFAULT_STRATEGIES;
let request: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function setStrategies(next: Strategy[]) {
  strategies = next;
  listeners.forEach(l => l());
}

function load() {
  request ??= fetch('/api/settings/strategies')
    .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
    .then(d => setStrategies(d.strategies))
    .catch(error => {
      request = null; // try again on the next mount
      console.error('Failed to load strategies:', error);
    });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useStrategies(): Strategy[] {
  useEffect(load, []);
  return useSyncExternalStore(subscribe, () => strategies, () => DEFAULT_STRATEGIES);
}
