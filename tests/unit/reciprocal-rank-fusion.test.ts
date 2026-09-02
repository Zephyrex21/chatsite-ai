import { describe, it, expect } from 'vitest';
import { reciprocalRankFusion } from '@/lib/rag/reciprocal-rank-fusion';

describe('reciprocalRankFusion', () => {
  it('gives the top item of a single ranking the highest fused score', () => {
    const scores = reciprocalRankFusion([['a', 'b', 'c']]);
    expect(scores.get('a')!).toBeGreaterThan(scores.get('b')!);
    expect(scores.get('b')!).toBeGreaterThan(scores.get('c')!);
  });

  it('boosts an item that ranks well across multiple rankings over one that ranks well in only one', () => {
    // 'x' is #1 in both rankings; 'y' is #1 in only the first.
    const scores = reciprocalRankFusion([
      ['x', 'y', 'z'],
      ['x', 'z', 'y'],
    ]);
    expect(scores.get('x')!).toBeGreaterThan(scores.get('y')!);
    expect(scores.get('x')!).toBeGreaterThan(scores.get('z')!);
  });

  it('does not penalize an item missing from one ranking with a worst-case rank', () => {
    // 'b' is missing entirely from the second ranking, rather than
    // trailing at the end of it.
    const scores = reciprocalRankFusion([['a', 'b'], ['a']]);
    // 'b' still gets exactly its contribution from the first ranking,
    // nothing subtracted for its absence from the second.
    expect(scores.get('b')).toBeCloseTo(1 / (60 + 1), 10);
  });

  it('supports combining more than two rankings', () => {
    const scores = reciprocalRankFusion([
      ['a', 'b'],
      ['b', 'a'],
      ['a', 'b'],
    ]);
    expect(scores.get('a')!).toBeGreaterThan(scores.get('b')!);
  });

  it('respects a custom k value', () => {
    const defaultScores = reciprocalRankFusion([['a']]);
    const customScores = reciprocalRankFusion([['a']], 1);
    // A smaller k gives the top rank a larger score (1/(1+0) vs 1/(60+0)).
    expect(customScores.get('a')!).toBeGreaterThan(defaultScores.get('a')!);
  });

  it('returns an empty map for no rankings', () => {
    expect(reciprocalRankFusion([]).size).toBe(0);
  });

  it('compares items by reference, so distinct objects with equal content are treated as different items', () => {
    const a1 = { id: 'a' };
    const a2 = { id: 'a' };
    const scores = reciprocalRankFusion([[a1], [a2]]);
    expect(scores.get(a1)).toBeCloseTo(1 / 60, 10);
    expect(scores.get(a2)).toBeCloseTo(1 / 60, 10);
  });
});
