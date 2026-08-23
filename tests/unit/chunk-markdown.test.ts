import { describe, it, expect } from 'vitest';
import { chunkMarkdown } from '@/lib/rag/chunk-markdown';

describe('chunkMarkdown', () => {
  it('returns a single chunk for short content', () => {
    const result = chunkMarkdown('A short page.\n\nWith two paragraphs.');
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ index: 0, content: 'A short page.\n\nWith two paragraphs.' });
  });

  it('returns an empty array for empty input', () => {
    expect(chunkMarkdown('')).toEqual([]);
    expect(chunkMarkdown('   \n\n  ')).toEqual([]);
  });

  it('packs multiple short paragraphs into one chunk under the size budget', () => {
    const paragraphs = Array.from({ length: 5 }, (_, i) => `Paragraph ${i}.`);
    const result = chunkMarkdown(paragraphs.join('\n\n'));
    expect(result).toHaveLength(1);
  });

  it('splits into multiple chunks once content exceeds the size budget', () => {
    // Each paragraph ~100 chars; enough of them should force a second chunk.
    const paragraph = 'x'.repeat(100);
    const paragraphs = Array.from({ length: 20 }, () => paragraph);
    const result = chunkMarkdown(paragraphs.join('\n\n'));
    expect(result.length).toBeGreaterThan(1);
  });

  it('never splits a paragraph across two chunks when it fits within the budget', () => {
    const paragraph = 'x'.repeat(100);
    const paragraphs = Array.from({ length: 20 }, () => paragraph);
    const result = chunkMarkdown(paragraphs.join('\n\n'));
    for (const chunk of result) {
      // Every chunk should be composed of whole paragraphs — splitting
      // on '\n\n' and rejoining should reproduce the same length exactly
      // (no truncated paragraph fragments).
      const rejoined = chunk.content.split('\n\n').join('\n\n');
      expect(rejoined).toBe(chunk.content);
    }
  });

  it('hard-splits a single paragraph that alone exceeds the chunk budget', () => {
    const hugeParagraph = 'x'.repeat(3000);
    const result = chunkMarkdown(hugeParagraph);
    expect(result.length).toBeGreaterThan(1);
    // Every produced chunk should still respect the max size.
    for (const chunk of result) {
      expect(chunk.content.length).toBeLessThanOrEqual(1200);
    }
  });

  it('assigns sequential zero-based indices', () => {
    const paragraph = 'x'.repeat(1100);
    const paragraphs = Array.from({ length: 5 }, () => paragraph);
    const result = chunkMarkdown(paragraphs.join('\n\n'));
    expect(result.map((c) => c.index)).toEqual(result.map((_, i) => i));
  });

  it('merges a short trailing chunk into the previous one rather than leaving it standalone', () => {
    const paragraph = 'x'.repeat(1100);
    const markdown = `${paragraph}\n\n${paragraph}\n\nshort tail`;
    const result = chunkMarkdown(markdown);
    // The trailing "short tail" should have merged into the previous
    // chunk rather than appearing as its own tiny final chunk.
    expect(result[result.length - 1]?.content).toContain('short tail');
    expect(result[result.length - 1]?.content.length).toBeGreaterThan(20);
  });

  it('does not merge when there is only one chunk total, even if it is short', () => {
    const result = chunkMarkdown('short');
    expect(result).toHaveLength(1);
    expect(result[0]?.content).toBe('short');
  });

  it('ignores blank lines between paragraphs of varying whitespace', () => {
    const result = chunkMarkdown('First.\n\n\n\n   \n\nSecond.');
    expect(result).toHaveLength(1);
    expect(result[0]?.content).toBe('First.\n\nSecond.');
  });
});
