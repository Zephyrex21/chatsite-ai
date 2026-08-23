import type { RetrievedChunk } from './retrieval.service';

export interface SiteLookup {
  url: string;
  title: string | null;
}

export interface CitedSource {
  index: number;
  siteUrl: string;
  siteTitle: string | null;
  snippet: string;
}

const CITATION_PATTERN = /\[(\d+)\]/g;
const SNIPPET_MAX_CHARS = 240;

/** Every distinct citation number appearing in the answer, ascending, deduplicated. */
export function extractCitedIndices(answerText: string): number[] {
  const found = new Set<number>();
  for (const match of answerText.matchAll(CITATION_PATTERN)) {
    const n = Number(match[1]);
    if (Number.isFinite(n) && n > 0) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * `orderedChunks` must be in the exact same order used to build the
 * prompt's numbered excerpt list (buildGroundedPromptFromChunks) — a
 * citation number `n` is resolved as `orderedChunks[n - 1]`, not looked
 * up by any id, so the two call sites have to agree on ordering. This
 * keeps the citation contract to "same array, same order" rather than
 * needing a separate id-to-number mapping threaded through both places.
 *
 * A citation number the model invented (out of range, or a number that
 * was never in the excerpt list) is silently dropped rather than
 * treated as an error — the model citing "[9]" when only 6 excerpts
 * existed is a model mistake, not something worth surfacing to the user
 * as a broken citation.
 */
export function buildCitedSources(
  answerText: string,
  orderedChunks: RetrievedChunk[],
  siteLookup: Map<string, SiteLookup>,
): CitedSource[] {
  const citedIndices = extractCitedIndices(answerText);
  if (citedIndices.length === 0) return [];

  const sources: CitedSource[] = [];
  for (const citationNumber of citedIndices) {
    const chunk = orderedChunks[citationNumber - 1];
    if (!chunk) continue;

    const site = siteLookup.get(chunk.siteId);
    if (!site) continue;

    sources.push({
      index: citationNumber,
      siteUrl: site.url,
      siteTitle: site.title,
      snippet: chunk.content.slice(0, SNIPPET_MAX_CHARS).trim(),
    });
  }
  return sources;
}
