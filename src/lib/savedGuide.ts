import { GuideBundleSchema, GuideSchema, type GuideBundle } from './guide-schema';

const KEY = 'studysweet:saved-guide';
let memory: GuideBundle | null = null;
let loaded = false;

/** Parse a saved .json (bundle or a single guide). Throws a readable error. */
export function parseSavedGuide(text: string): GuideBundle {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const bundle = GuideBundleSchema.safeParse(json);
  if (bundle.success) return bundle.data;
  const single = GuideSchema.safeParse(json);
  if (single.success) return { version: 1, guides: [single.data] };
  throw new Error('That file is not a study guide saved from this app.');
}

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
