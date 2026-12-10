import { GuideBundleSchema, type GuideBundle } from './guide-schema';

const KEY = 'studysweet:saved-guide';
let memory: GuideBundle | null = null;
let loaded = false;

export function setSavedGuide(b: GuideBundle) {
  memory = b;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(b));
  } catch {
    // storage full or unavailable: keep the in-memory copy
  }
}

export function getSavedGuide(): GuideBundle | null {
  if (memory || loaded) return memory;
  loaded = true; // parse sessionStorage at most once (also caches failures)
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) memory = GuideBundleSchema.parse(JSON.parse(raw));
  } catch {
    memory = null;
  }
  return memory;
}
