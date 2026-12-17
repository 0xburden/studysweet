import { ID_RE } from './guide-schema';
import { stripEmphasis } from './richtext';
import { hashString } from './shuffle';

export { ID_RE };

/**
 * Stable identities for objectives and questions. They are derived from
 * content (not array positions), so they survive export/import, quiz
 * regeneration with the same objectives, and answer reshuffling. Older
 * files without stored ids get the same ids computed on load.
 */

/** Lowercase, emphasis/markup and punctuation removed, whitespace collapsed. */
export function normText(s: string): string {
  return stripEmphasis(s)
    .replace(/[_^]\{([^}]*)\}/g, '$1')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}.%/<>≥≤+-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 53-bit-ish id from two independent 32-bit hashes, base36. */
function hashId(prefix: string, s: string): string {
  return `${prefix}_${hashString(s).toString(36)}${hashString(`~${s}`).toString(36)}`;
}

export function objectiveId(lectureTitle: string, objectiveText: string): string {
  return hashId('o', `${normText(lectureTitle)}|${normText(objectiveText)}`);
}

/**
 * Ids for a lecture's objectives, in order. Two objectives with the same text
 * would collide, so a repeat gets its position mixed in (first one unchanged).
 */
export function lectureObjectiveIds(lectureTitle: string, texts: string[]): string[] {
  const seen = new Set<string>();
  return texts.map((t, i) => {
    let id = objectiveId(lectureTitle, t);
    if (seen.has(id)) id = objectiveId(lectureTitle, `${t}#${i + 1}`);
    seen.add(id);
    return id;
  });
}

/** Question identity: the stem plus the correct option text (letters are shuffled, so they don't count). */
export function questionId(stem: string, correctText: string): string {
  return hashId('q', `${normText(stem)}|${normText(correctText)}`);
}

const STOP = new Set(
  'a an the of to in on for and or with by is are was were be been at as from that this which what who whom whose most least best likely following than then into its it his her their your you does do did has have had will would should could can may might not no'.split(
    ' ',
  ),
);

/** Content words of a stem (stopwords dropped). */
export function contentTokens(s: string, opts: { numbers?: boolean } = {}): Set<string> {
  const keepNumbers = opts.numbers ?? true;
  return new Set(
    normText(s)
      .split(' ')
      .map((t) => t.replace(/^[.,/]+|[.,/]+$/g, ''))
      .filter((t) => t.length > 0 && !STOP.has(t) && (keepNumbers || !/\d/.test(t))),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0; // nothing to compare; exact matches are caught separately
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}
