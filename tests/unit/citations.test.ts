import { describe, it, expect } from 'vitest';
import { extractCitedIndices, buildCitedSources, type SiteLookup } from '@/lib/rag/citations';
import type { RetrievedChunk } from '@/lib/rag/retrieval.service';

describe('extractCitedIndices', () => {
  it('extracts a single citation', () => {
    expect(extractCitedIndices('The sky is blue[1].')).toEqual([1]);
  });

  it('extracts multiple distinct citations in ascending order', () => {
    expect(extractCitedIndices('First fact[2]. Second fact[1].')).toEqual([1, 2]);
  });

  it('deduplicates a citation used more than once', () => {
    expect(extractCitedIndices('Fact one[1]. Fact two[1] as well.')).toEqual([1]);
  });

  it('returns an empty array when there are no citations', () => {
    expect(extractCitedIndices('Just a plain answer with no citations.')).toEqual([]);
  });

  it('ignores non-numeric bracket content', () => {
    expect(extractCitedIndices('See the [reference] section.')).toEqual([]);
  });
});

function makeChunk(siteId: string, content: string): RetrievedChunk {
  return { siteId, content, chunkIndex: 0, similarity: 0.9 };
}

describe('buildCitedSources', () => {
  const siteLookup = new Map<string, SiteLookup>([
    ['site-1', { url: 'https://example.com', title: 'Example' }],
  ]);

  it('returns an empty array when the answer cites nothing', () => {
    const chunks = [makeChunk('site-1', 'Some content.')];
    expect(buildCitedSources('No citations here.', chunks, siteLookup)).toEqual([]);
  });

  it('resolves a citation number to the chunk at that array position', () => {
    const chunks = [makeChunk('site-1', 'First chunk content.')];
    const result = buildCitedSources('An answer[1].', chunks, siteLookup);
    expect(result).toEqual([
      {
        index: 1,
        siteUrl: 'https://example.com',
        siteTitle: 'Example',
        snippet: 'First chunk content.',
        similarity: 0.9,
        chunkIndex: 0,
      },
    ]);
  });

  it('resolves multiple citations to their respective chunks', () => {
    const chunks = [makeChunk('site-1', 'Chunk A'), makeChunk('site-1', 'Chunk B')];
    const result = buildCitedSources('Fact one[1], fact two[2].', chunks, siteLookup);
    expect(result.map((s) => s.snippet)).toEqual(['Chunk A', 'Chunk B']);
  });

  it('silently drops a citation number outside the chunk list range', () => {
    const chunks = [makeChunk('site-1', 'Only chunk')];
    const result = buildCitedSources('An answer[1] and a made-up one[9].', chunks, siteLookup);
    expect(result).toHaveLength(1);
    expect(result[0]?.index).toBe(1);
  });

  it('silently drops a citation whose chunk site is not in the lookup', () => {
    const chunks = [makeChunk('unknown-site', 'Orphan chunk')];
    const result = buildCitedSources('An answer[1].', chunks, siteLookup);
    expect(result).toEqual([]);
  });

  it('truncates a long chunk to a snippet rather than including the full text', () => {
    const chunks = [makeChunk('site-1', 'x'.repeat(1000))];
    const result = buildCitedSources('An answer[1].', chunks, siteLookup);
    expect(result[0]?.snippet.length).toBeLessThanOrEqual(600);
  });

  it('resolves citations across multiple sites correctly', () => {
    const multiSiteLookup = new Map<string, SiteLookup>([
      ['site-1', { url: 'https://example.com', title: 'Example' }],
      ['site-2', { url: 'https://other.com', title: null }],
    ]);
    const chunks = [makeChunk('site-1', 'From site one'), makeChunk('site-2', 'From site two')];
    const result = buildCitedSources('First[1], second[2].', chunks, multiSiteLookup);
    expect(result[0]?.siteUrl).toBe('https://example.com');
    expect(result[1]?.siteUrl).toBe('https://other.com');
    expect(result[1]?.siteTitle).toBeNull();
  });
});
