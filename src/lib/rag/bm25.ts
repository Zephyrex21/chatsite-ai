// Standard Okapi BM25 constants — the values used in essentially every
// reference implementation and in Lucene/Elasticsearch's defaults.
const K1 = 1.5;
const B = 0.75;

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

/**
 * Scores every document in `documents` against `query` using Okapi BM25
 * — classic lexical/keyword relevance, as opposed to the semantic
 * relevance cosine similarity over embeddings already provides.
 * Deliberately no stemming or stopword removal: this runs over a
 * page's own chunks (dozens, not millions), so the precision loss from
 * matching only exact word forms is a reasonable trade for staying
 * simple and dependency-free, and questions tend to reuse a page's own
 * vocabulary rather than paraphrase it.
 *
 * Scores are unbounded and only meaningful relative to each other within
 * this same call (they depend on this exact document set's average
 * length and term frequencies) — never compare a score from one call to
 * a score from another. See RetrievalService for how these get combined
 * with cosine similarity via Reciprocal Rank Fusion rather than by
 * comparing raw scores directly, which is exactly because of this.
 *
 * Returns one score per document, same order as `documents`. An empty
 * query (no alphanumeric tokens) or an empty document list returns all
 * zeros rather than throwing.
 */
export function scoreBm25(query: string, documents: string[]): number[] {
  const queryTerms = Array.from(new Set(tokenize(query)));
  if (queryTerms.length === 0 || documents.length === 0) {
    return documents.map(() => 0);
  }

  const docTokens = documents.map(tokenize);
  const docLengths = docTokens.map((tokens) => tokens.length);
  const avgDocLength = docLengths.reduce((sum, len) => sum + len, 0) / documents.length || 1;

  const termFrequencies = docTokens.map((tokens) => {
    const freq = new Map<string, number>();
    for (const term of tokens) freq.set(term, (freq.get(term) ?? 0) + 1);
    return freq;
  });

  const n = documents.length;
  const idf = new Map<string, number>();
  for (const term of queryTerms) {
    const documentFrequency = termFrequencies.filter((freq) => freq.has(term)).length;
    // The "+1" (Okapi BM25+ style) keeps this non-negative even for a
    // term that appears in more than half the corpus, where the
    // classic BM25 IDF formula would otherwise go negative and
    // subtract from a document's score for matching a common word.
    idf.set(term, Math.log((n - documentFrequency + 0.5) / (documentFrequency + 0.5) + 1));
  }

  return documents.map((_, docIndex) => {
    const freq = termFrequencies[docIndex]!;
    const docLength = docLengths[docIndex]!;
    let score = 0;
    for (const term of queryTerms) {
      const tf = freq.get(term) ?? 0;
      if (tf === 0) continue;
      const termIdf = idf.get(term) ?? 0;
      const numerator = tf * (K1 + 1);
      const denominator = tf + K1 * (1 - B + (B * docLength) / avgDocLength);
      score += termIdf * (numerator / denominator);
    }
    return score;
  });
}
