import { emptyHistory, mergeHistory, parseHistory, type History } from './history';

/**
 * Client-only persistence for the learning history: localStorage in this
 * browser, never sent to the server. Works with useSyncExternalStore and
 * stays in sync across tabs.
 */
const KEY = 'studysweet:progress';
/** Where unreadable data is kept so it is never lost by a later save. */
const BACKUP_KEY = 'studysweet:progress:unreadable';
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

let cache: History | null = null;
let loadError: string | null = null;
const listeners = new Set<() => void>();

export class HistoryStorageError extends Error {}

let unreadableRaw: string | null = null;

function load(): History {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
    loadError = null;
    unreadableRaw = null;
    return raw ? parseHistory(JSON.parse(raw)) : emptyHistory();
  } catch (e) {
    // Never overwrite data we couldn't read: keep a copy, block saves, and let the user export or delete it.
    unreadableRaw = raw;
    try {
      if (raw !== null) localStorage.setItem(BACKUP_KEY, raw);
    } catch {
      // the original is still under KEY; saves are blocked below
    }
    loadError = `Your saved progress could not be read (${(e as Error).message}). It hasn't been changed: export it, or delete it, on the Progress page.`;
    return emptyHistory();
  }
}

export function getHistory(): History {
  if (!cache) cache = load();
  return cache;
}

export function historyLoadError(): string | null {
  getHistory();
  return loadError;
}

export function subscribeHistory(cb: () => void): () => void {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY && e.key !== null) return;
    cache = null;
    cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
}

function emit() {
  for (const l of listeners) l();
}

export function saveHistory(h: History) {
  if (loadError) throw new HistoryStorageError(loadError);
  write(h);
}

function write(h: History) {
  try {
    localStorage.setItem(KEY, JSON.stringify(h));
  } catch {
    throw new HistoryStorageError('Your browser storage is full, so progress could not be saved. Export your progress, then reset it.');
  }
  cache = h;
  loadError = null;
  emit();
}

export function updateHistory(fn: (h: History) => History) {
  saveHistory(fn(getHistory()));
}

/** Delete every trace of learning history from this browser. */
export function deleteHistory() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to delete
  }
  try {
    localStorage.removeItem(BACKUP_KEY);
  } catch {
    // nothing to delete
  }
  cache = emptyHistory();
  loadError = null;
  unreadableRaw = null;
  emit();
}

/** The stored progress; if it couldn't be read, the raw data as it is (so nothing is lost). */
export function exportHistoryJson(): string {
  const h = getHistory();
  return loadError && unreadableRaw !== null ? unreadableRaw : JSON.stringify(h);
}

/** Import a .progress.json (untrusted): validated, then merged into the current history. */
export async function importHistoryFile(file: File): Promise<void> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error('That progress file is too large.');
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const imported = parseHistory(json);
  // Importing over unreadable data replaces it (a copy stays under the backup key).
  write(mergeHistory(loadError ? emptyHistory() : getHistory(), imported));
}

export function progressFilename(): string {
  return `StudySweet progress ${new Date().toISOString().slice(0, 10)}.progress.json`;
}
