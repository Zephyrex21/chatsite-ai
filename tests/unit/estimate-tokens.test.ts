import { describe, it, expect } from 'vitest';
import { estimateTokens } from '@/lib/usage/estimate-tokens';

describe('estimateTokens', () => {
  it('returns 0 for no text at all', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('returns 0 when every argument is an empty string', () => {
    expect(estimateTokens('', '', '')).toBe(0);
  });

  it('estimates roughly 4 characters per token', () => {
    // 40 characters / 4 = exactly 10 tokens
    expect(estimateTokens('x'.repeat(40))).toBe(10);
  });

  it('rounds up a partial token rather than truncating', () => {
    // 41 characters / 4 = 10.25 -> rounds up to 11
    expect(estimateTokens('x'.repeat(41))).toBe(11);
  });

  it('never estimates below 1 for any non-empty input', () => {
    expect(estimateTokens('x')).toBe(1);
  });

  it('sums character counts across multiple arguments before estimating', () => {
    // 20 + 20 = 40 characters total / 4 = 10 tokens
    expect(estimateTokens('x'.repeat(20), 'y'.repeat(20))).toBe(10);
  });

  it('treats a mix of empty and non-empty arguments correctly', () => {
    expect(estimateTokens('', 'x'.repeat(40), '')).toBe(10);
  });
});
