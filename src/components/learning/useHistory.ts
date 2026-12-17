'use client';

import { useSyncExternalStore } from 'react';
import { emptyHistory, type History } from '@/lib/learning/history';
import { getHistory, subscribeHistory } from '@/lib/learning/store';

const SERVER: History = emptyHistory();

/** The learner's history (localStorage); an empty one during server rendering. */
export function useHistory(): History {
  return useSyncExternalStore(subscribeHistory, getHistory, () => SERVER);
}
