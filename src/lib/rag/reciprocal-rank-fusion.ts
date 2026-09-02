// The standard constant from the original RRF paper (Cormack, Clarke &
// Buettcher, 2009) — chosen there to dampen the influence of any single
// ranker's very top result, and widely reused unchanged since; there's
// no dataset-specific tuning happening here.
const DEFAULT_RRF_K = 60;

/**
 * Combines multiple independent rankings of the same items into one
 * fused ranking. Each item's fused score is the sum of 1/(k + rank)
 * across every ranking it appears in (rank is 0-based, so the top item
 * in a ranking contributes 1/k). An item missing from a ranking entirely
 * simply contributes nothing from that ranking, rather than being
 * penalized with a worst-case rank.
 *
 * This is the standard way to combine heterogeneous rankers — here,
 * cosine similarity (bounded, roughly 0-1) and BM25 (unbounded and
 * corpus-dependent) — without needing their raw scores to be on
 * comparable scales, which these two fundamentally aren't. Only the
 * *rank* each ranker assigns matters, not the score gap between
 * neighbors.
 *
 * Items are compared by reference (using them as Map keys), which is
 * exactly what RetrievalService needs — the same chunk record object
 * appears in both the cosine-ranked and BM25-ranked arrays it fuses.
 */
export function reciprocalRankFusion<T>(
  rankings: T[][],
  k: number = DEFAULT_RRF_K,
): Map<T, number> {
  const scores = new Map<T, number>();
  for (const ranking of rankings) {
    ranking.forEach((item, rank) => {
      scores.set(item, (scores.get(item) ?? 0) + 1 / (k + rank));
    });
  }
  return scores;
}
