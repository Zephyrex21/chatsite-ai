/**
 * Standard cosine similarity between two equal-length embedding vectors.
 * Returns a value in [-1, 1] (in practice [0, 1] for the same embedding
 * model's outputs, which are never anti-correlated in a meaningful way).
 *
 * Deliberately not using a vector-math library for one function this
 * small — see the comment on SiteChunk in schema.prisma for the broader
 * "brute-force cosine similarity over Float[] rather than pgvector"
 * reasoning this is part of.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`Cannot compare embeddings of different lengths (${a.length} vs ${b.length}).`);
  }
  if (a.length === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }

  if (normA === 0 || normB === 0) return 0;

  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
