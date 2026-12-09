import { describe, expect, it } from 'vitest';
import { assignBalancedLetters, hashString, isBalanced, mulberry32, shuffleOptions } from '@/lib/shuffle';

const qs = (n: number) => Array.from({ length: n }, (_, i) => ({ correct: `c${i}`, distractors: [`a${i}`, `b${i}`, `d${i}`] }));

describe('shuffle', () => {
  it('is deterministic for a seed', () => {
    expect(hashString('job:0')).toBe(hashString('job:0'));
    const a = shuffleOptions('c', ['x', 'y', 'z'], mulberry32(42));
    const b = shuffleOptions('c', ['x', 'y', 'z'], mulberry32(42));
    expect(a).toEqual(b);
    expect(a.options[['A', 'B', 'C', 'D'].indexOf(a.answer)]).toBe('c');
  });

  it.each([4, 10, 15, 30])('balances %i questions within ±1 of n/4', (n) => {
    for (let s = 0; s < 25; s++) {
      const res = assignBalancedLetters(qs(n), `job${s}:0`);
      expect(res).toHaveLength(n);
      expect(isBalanced(res.map((r) => r.answer))).toBe(true);
      res.forEach((r, i) => expect(r.options[['A', 'B', 'C', 'D'].indexOf(r.answer)]).toBe(`c${i}`));
    }
  });

  it('keeps all options', () => {
    const [r] = assignBalancedLetters(qs(1), 'x');
    expect([...r.options].sort()).toEqual(['a0', 'b0', 'c0', 'd0']);
  });
});
