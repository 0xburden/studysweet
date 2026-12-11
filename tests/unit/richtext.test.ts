import { describe, expect, it } from 'vitest';
import { parseRich, richToPlain, stripHtml } from '@/lib/richtext';

describe('parseRich', () => {
  it('parses bold, italic, sub, sup', () => {
    expect(parseRich('**IRIS** *stage* HCO_{3} BW^{0.75}')).toEqual([
      { type: 'b', children: [{ type: 'text', text: 'IRIS' }] },
      { type: 'text', text: ' ' },
      { type: 'i', children: [{ type: 'text', text: 'stage' }] },
      { type: 'text', text: ' HCO' },
      { type: 'sub', children: [{ type: 'text', text: '3' }] },
      { type: 'text', text: ' BW' },
      { type: 'sup', children: [{ type: 'text', text: '0.75' }] },
    ]);
  });
  it('nests markup inside bold', () => {
    expect(richToPlain('**NaHCO_{3}** dose')).toBe('NaHCO3 dose');
    expect(parseRich('**NaHCO_{3}**')[0]).toMatchObject({ type: 'b', children: [{ text: 'NaHCO' }, { type: 'sub' }] });
  });
  it('leaves stray asterisks and arithmetic alone', () => {
    expect(richToPlain('2 * 3 = 6')).toBe('2 * 3 = 6');
    expect(parseRich('steroids* only')).toEqual([{ type: 'text', text: 'steroids* only' }]);
    expect(parseRich('a_b and x^2')).toEqual([{ type: 'text', text: 'a_b and x^2' }]);
  });
  it('never yields HTML nodes', () => {
    const nodes = parseRich('<script>alert(1)</script>');
    expect(nodes).toEqual([{ type: 'text', text: '<script>alert(1)</script>' }]);
  });
});

describe('stripHtml', () => {
  it('converts simple tags to markup and drops the rest', () => {
    expect(stripHtml('<b>x</b> H<sub>2</sub>O <span class="a">y</span><br/>z')).toBe('**x** H_{2}O y z');
  });
});

describe('stripEmphasis', () => {
  it('drops bold and italics but keeps sub/superscripts', async () => {
    const { stripEmphasis } = await import('@/lib/richtext');
    expect(stripEmphasis('**Stage III** with *HCO_{3}* and BW^{**0.75**}')).toBe('Stage III with HCO_{3} and BW^{0.75}');
    expect(stripEmphasis('2 * 3 = 6')).toBe('2 * 3 = 6');
  });
});
