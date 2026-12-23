import { useSyncExternalStore } from 'react';

import { type OverviewState, snapshot, subscribe } from './store.ts';

export function useOverview(): OverviewState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
