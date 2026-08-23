/**
 * Splits a scraped page's markdown into retrievable chunks. Deliberately a
 * plain, deterministic paragraph-packing algorithm rather than anything
 * embedding-aware or LLM-based — chunking only needs to produce
 * reasonably-sized, semantically coherent slices; the embedding model
 * (called separately, once per chunk) is what actually captures meaning.
 *
 * Strategy: split on blank lines (paragraph boundaries), then greedily
 * pack consecutive paragraphs into chunks up to MAX_CHUNK_CHARS without
 * ever splitting a paragraph across two chunks — except when a single
 * paragraph itself exceeds the budget, which does get hard-split (a wall
 * of unbroken text, e.g. a minified code block, would otherwise produce
 * one giant unretrievable chunk).
 */

const MAX_CHUNK_CHARS = 1200;
const MIN_CHUNK_CHARS = 200; // avoid a stray one-line trailing "chunk"

export interface Chunk {
  index: number;
  content: string;
}

export function chunkMarkdown(markdown: string): Chunk[] {
  const paragraphs = markdown
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const chunks: string[] = [];
  let current = '';

  for (const paragraph of paragraphs) {
    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;

    if (candidate.length <= MAX_CHUNK_CHARS) {
      current = candidate;
      continue;
    }

    // Adding this paragraph would overflow the budget — flush what's
    // accumulated so far (if anything), then decide how to handle the
    // paragraph that didn't fit.
    if (current) {
      chunks.push(current);
      current = '';
    }

    if (paragraph.length <= MAX_CHUNK_CHARS) {
      current = paragraph;
    } else {
      // A single paragraph longer than the whole budget — hard-split it
      // rather than producing one oversized, poorly-embeddable chunk.
      for (let i = 0; i < paragraph.length; i += MAX_CHUNK_CHARS) {
        chunks.push(paragraph.slice(i, i + MAX_CHUNK_CHARS));
      }
    }
  }
  if (current) chunks.push(current);

  // A short *trailing* chunk (e.g. a lone "Thanks for reading!" paragraph
  // left over at the end) merges into the previous one instead of
  // standing alone — it's rarely meaningful as its own retrievable unit.
  // Deliberately only the last chunk, not any short chunk anywhere in the
  // sequence: merging an arbitrary short chunk into its predecessor could
  // push that predecessor back over MAX_CHUNK_CHARS, which the trailing
  // case can't do since nothing merges into it afterward.
  if (chunks.length >= 2) {
    const last = chunks[chunks.length - 1];
    const secondToLast = chunks[chunks.length - 2];
    if (last !== undefined && secondToLast !== undefined && last.length < MIN_CHUNK_CHARS) {
      chunks[chunks.length - 2] = `${secondToLast}\n\n${last}`;
      chunks.pop();
    }
  }

  return chunks.map((content, index) => ({ index, content }));
}
