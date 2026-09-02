import { describe, it, expect } from 'vitest';
import { hasContentChanged } from '@/lib/services/recrawl/diff';

describe('hasContentChanged', () => {
  it('returns false for identical markdown', () => {
    expect(hasContentChanged('# Title\n\nSome text.', '# Title\n\nSome text.')).toBe(false);
  });

  it('returns false when only whitespace differs (re-wrapped paragraphs, indentation)', () => {
    const original = '# Title\n\nSome   text   here.';
    const rewrapped = '# Title\nSome text\nhere.';
    expect(hasContentChanged(original, rewrapped)).toBe(false);
  });

  it('returns true when the actual words change', () => {
    const original = '# Pricing\n\nBasic plan: $9/month.';
    const updated = '# Pricing\n\nBasic plan: $12/month.';
    expect(hasContentChanged(original, updated)).toBe(true);
  });

  it('returns true when content is added', () => {
    const original = '# Pricing\n\nBasic plan: $9/month.';
    const updated = '# Pricing\n\nBasic plan: $9/month.\n\nPro plan: $29/month.';
    expect(hasContentChanged(original, updated)).toBe(true);
  });

  it('returns true when content is removed', () => {
    const original = '# Pricing\n\nBasic plan: $9/month.\n\nPro plan: $29/month.';
    const updated = '# Pricing\n\nBasic plan: $9/month.';
    expect(hasContentChanged(original, updated)).toBe(true);
  });

  it('treats leading/trailing whitespace differences as unchanged', () => {
    expect(hasContentChanged('  Some text.  ', 'Some text.')).toBe(false);
  });

  it('returns false for two empty strings', () => {
    expect(hasContentChanged('', '')).toBe(false);
  });

  it('returns true when going from empty to non-empty', () => {
    expect(hasContentChanged('', 'New content appeared.')).toBe(true);
  });
});
