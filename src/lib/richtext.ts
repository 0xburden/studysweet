/**
 * Tiny inline markup subset used in all guide text fields:
 *   **bold**   *italic*   _{sub}   ^{sup}
 * Anything else is plain text. HTML is never interpreted.
 */
export type RichNode =
  | { type: 'text'; text: string }
  | { type: 'b' | 'i' | 'sub' | 'sup'; children: RichNode[] };

/** Remove HTML tags/entities the model may emit, keeping text content. */
export function stripHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(strong|b)>/gi, '**')
    .replace(/<\/?(em|i)>/gi, '*')
    .replace(/<sub>(.*?)<\/sub>/gi, '_{$1}')
    .replace(/<sup>(.*?)<\/sup>/gi, '^{$1}')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function findClosingBrace(s: string, start: number): number {
  let depth = 1;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function parseRich(input: string): RichNode[] {
  const out: RichNode[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ type: 'text', text: buf });
    buf = '';
  };
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    // _{sub} / ^{sup}
    if ((ch === '_' || ch === '^') && input[i + 1] === '{') {
      const end = findClosingBrace(input, i + 2);
      if (end !== -1) {
        flush();
        out.push({ type: ch === '_' ? 'sub' : 'sup', children: parseRich(input.slice(i + 2, end)) });
        i = end + 1;
        continue;
      }
    }
    // **bold**
    if (ch === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2);
      if (end !== -1 && end > i + 2) {
        flush();
        out.push({ type: 'b', children: parseRich(input.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }
    // *italic* (must not start with whitespace, so "2 * 3" stays literal)
    if (ch === '*' && input[i + 1] !== '*' && input[i + 1] !== undefined && !/\s/.test(input[i + 1])) {
      let end = -1;
      for (let j = i + 1; j < input.length; j++) {
        if (input[j] === '*' && input[j + 1] !== '*' && input[j - 1] !== '*' && !/\s/.test(input[j - 1])) {
          end = j;
          break;
        }
      }
      if (end !== -1) {
        flush();
        out.push({ type: 'i', children: parseRich(input.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

/** Plain-text rendering (for filenames, CSS strings, accessibility labels). */
export function richToPlain(input: string): string {
  const walk = (nodes: RichNode[]): string =>
    nodes.map((n) => (n.type === 'text' ? n.text : walk(n.children))).join('');
  return walk(parseRich(input));
}

/** Serialize nodes back to the markup subset. */
function serialize(nodes: RichNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
          return n.text;
        case 'b':
          return `**${serialize(n.children)}**`;
        case 'i':
          return `*${serialize(n.children)}*`;
        case 'sub':
          return `_{${serialize(n.children)}}`;
        case 'sup':
          return `^{${serialize(n.children)}}`;
      }
    })
    .join('');
}

/**
 * Remove bold and italics but keep subscripts/superscripts (NaHCO_{3},
 * BW^{0.75}). Used for MCQ stems and options: emphasis there hints at the
 * answer. Rationales keep their formatting.
 */
export function stripEmphasis(input: string): string {
  const walk = (nodes: RichNode[]): RichNode[] =>
    nodes.flatMap((n) => {
      if (n.type === 'b' || n.type === 'i') return walk(n.children);
      if (n.type === 'sub' || n.type === 'sup') return [{ ...n, children: walk(n.children) }];
      return [n];
    });
  return serialize(walk(parseRich(input)));
}
