import type { AiClient } from '@/lib/ai/types';
import type { SiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { chunkMarkdown } from './chunk-markdown';
import { cosineSimilarity } from './cosine-similarity';
import { scoreBm25 } from './bm25';
import { reciprocalRankFusion } from './reciprocal-rank-fusion';

export interface IndexableSite {
  id: string;
  markdown: string;
}

export interface RetrievedChunk {
  siteId: string;
  content: string;
  /** Position within its source page — surfaced to citations as "paragraph N"-style context. */
  chunkIndex: number;
  similarity: number;
}

const DEFAULT_TOP_K = 6;
// A much looser floor than a cosine-only pipeline would use (this used
// to be 0.5). BM25 now shares the job of ruling out irrelevant chunks —
// see retrieveRelevantChunks below — so cosine only needs to rule out
// results that are almost certainly unrelated (near-orthogonal
// embeddings), not carry the entire relevance bar by itself. A chunk
// with mediocre cosine similarity but an exact keyword match (a product
// name, a price, a code identifier the embedding model doesn't weight
// heavily) is precisely the case hybrid retrieval exists to rescue —
// filtering it out here before BM25 ever sees it would defeat that.
const MIN_SIMILARITY = 0.15;

/**
 * Owns both halves of RAG: turning a scraped page into embedded, storable
 * chunks (once per site, cached exactly like SuggestionService caches
 * starter questions), and turning a question into the handful of chunks
 * across one or more sites most likely to answer it.
 *
 * Retrieval is hybrid: cosine similarity over embeddings (semantic
 * relevance) combined with BM25 (lexical/keyword relevance) via
 * Reciprocal Rank Fusion, rather than cosine similarity alone. The two
 * signals catch different failure modes — cosine similarity misses exact
 * keyword matches phrased differently than the embedding model expects
 * to weight them (a specific price, a product SKU, a code identifier);
 * BM25 misses paraphrases and synonyms. Fusing their rankings (not their
 * raw scores — see reciprocal-rank-fusion.ts for why) gets both without
 * either one's blind spot dominating.
 *
 * Both halves are computed in application code rather than in the
 * database — see the comment on SiteChunk in schema.prisma for why
 * that's a deliberate choice at this scale rather than a shortcut.
 */
export class RetrievalService {
  constructor(
    private readonly aiClient: AiClient,
    private readonly repository: SiteChunkRepository,
  ) {}

  /**
   * Chunks and embeds a site's content if it hasn't been already. Safe to
   * call on every session creation / crawl — a no-op after the first
   * successful call for a given site. Never throws: an embedding failure
   * here just means retrieveRelevantChunks() later finds nothing for this
   * site and ChatService falls back to the full-page prompt.
   */
  async ensureIndexed(site: IndexableSite): Promise<void> {
    if (await this.repository.hasChunks(site.id)) return;

    const chunks = chunkMarkdown(site.markdown);
    if (chunks.length === 0) return;

    const embeddings = await this.aiClient.embedTexts({
      texts: chunks.map((c) => c.content),
      taskType: 'RETRIEVAL_DOCUMENT',
    });
    if (embeddings.length !== chunks.length) return;

    await this.repository.createMany(
      chunks.map((chunk, i) => ({
        siteId: site.id,
        index: chunk.index,
        content: chunk.content,
        embedding: embeddings[i] ?? [],
      })),
    );
  }

  /**
   * Returns up to `topK` chunks across the given sites, most relevant to
   * `question` first — a hybrid of cosine similarity and BM25 fused by
   * rank (see the class doc comment and reciprocal-rank-fusion.ts). The
   * `similarity` on each returned chunk is still plain cosine similarity,
   * not the fused score — it's what citations show the user as a "match
   * %", and a rank-fusion score isn't a meaningful percentage to show
   * anyone.
   *
   * An empty result (no chunks indexed yet, embedding call failed, or
   * nothing scored above MIN_SIMILARITY) is a normal, expected outcome —
   * the caller falls back to non-RAG behavior, not an error condition.
   */
  async retrieveRelevantChunks(
    siteIds: string[],
    question: string,
    topK: number = DEFAULT_TOP_K,
  ): Promise<RetrievedChunk[]> {
    const allChunks = await this.repository.findBySiteIds(siteIds);
    if (allChunks.length === 0) return [];

    const [questionEmbedding] = await this.aiClient.embedTexts({
      texts: [question],
      taskType: 'RETRIEVAL_QUERY',
    });
    if (!questionEmbedding) return [];

    const candidates = allChunks
      .map((chunk) => ({
        chunk,
        similarity: cosineSimilarity(questionEmbedding, chunk.embedding),
      }))
      .filter((c) => c.similarity >= MIN_SIMILARITY);
    if (candidates.length === 0) return [];

    const bm25Scores = scoreBm25(
      question,
      candidates.map((c) => c.chunk.content),
    );

    const rankedByCosine = [...candidates]
      .sort((a, b) => b.similarity - a.similarity)
      .map((c) => c.chunk);
    const rankedByBm25 = candidates
      .map((c, i) => ({ chunk: c.chunk, score: bm25Scores[i] ?? 0 }))
      .sort((a, b) => b.score - a.score)
      .map((c) => c.chunk);

    const fusedScores = reciprocalRankFusion([rankedByCosine, rankedByBm25]);

    return (
      candidates
        .map(({ chunk, similarity }) => ({ chunk, similarity, fused: fusedScores.get(chunk) ?? 0 }))
        // Ties in fused rank (most commonly: neither ranker's ordering
        // actually differs, e.g. the question shares no keywords with
        // either candidate) break toward the higher cosine similarity,
        // so a genuine tie never becomes an arbitrary array-order
        // artifact.
        .sort((a, b) => b.fused - a.fused || b.similarity - a.similarity)
        .slice(0, topK)
        .map(({ chunk, similarity }): RetrievedChunk => ({
          siteId: chunk.siteId,
          content: chunk.content,
          chunkIndex: chunk.index,
          similarity,
        }))
    );
  }
}
