import { describe, it, expect } from 'vitest';
import { scoreBm25 } from '@/lib/rag/bm25';

describe('scoreBm25', () => {
  it('scores a document containing the query term higher than one that does not', () => {
    const scores = scoreBm25('pricing', [
      'This page has nothing to do with the topic at hand.',
      'Our pricing starts at $9 per month for the basic plan.',
    ]);

    expect(scores[1]).toBeGreaterThan(scores[0]!);
  });

  it('scores a document mentioning the term more often higher than one mentioning it once', () => {
    const scores = scoreBm25('widget', [
      'We sell one widget.',
      "Our widget is a great widget, the best widget you can buy, a real widget lover's widget.",
    ]);

    expect(scores[1]).toBeGreaterThan(scores[0]!);
  });

  it('is case-insensitive', () => {
    const scores = scoreBm25('Pricing', ['Our PRICING plan is simple.']);
    expect(scores[0]).toBeGreaterThan(0);
  });

  it('returns all zeros for a query with no alphanumeric tokens', () => {
    const scores = scoreBm25('???', ['Some real content here.']);
    expect(scores).toEqual([0]);
  });

  it('returns an empty array for an empty document list', () => {
    expect(scoreBm25('anything', [])).toEqual([]);
  });

  it('returns zero for every document when none contain any query term', () => {
    const scores = scoreBm25('nonexistentterm', ['first document', 'second document']);
    expect(scores).toEqual([0, 0]);
  });

  it('does not throw on an empty document string', () => {
    const scores = scoreBm25('pricing', ['', 'Our pricing is great.']);
    expect(scores[0]).toBe(0);
    expect(scores[1]).toBeGreaterThan(0);
  });
});
