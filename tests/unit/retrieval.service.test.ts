import { describe, it, expect } from 'vitest';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import type { AiClient, EmbedTextsParams } from '@/lib/ai/types';
import type {
  SiteChunkRepository,
  SiteChunkRecord,
  CreateChunkInput,
} from '@/lib/repositories/site-chunk.repository';

class FakeAiClient implements AiClient {
  public embedCalls: EmbedTextsParams[] = [];
  constructor(private readonly embeddings: number[][] | (() => Promise<number[][]>) = []) {}

  async *streamAnswer(): AsyncGenerator<string> {
    throw new Error('not used by these tests');
  }
  async suggestQuestions(): Promise<string[]> {
    return [];
  }
  async embedTexts(params: EmbedTextsParams): Promise<number[][]> {
    this.embedCalls.push(params);
    return typeof this.embeddings === 'function' ? this.embeddings() : this.embeddings;
  }
  async extractStructuredData(): Promise<Record<string, string>[]> {
    return [];
  }
}

class FakeSiteChunkRepository implements SiteChunkRepository {
  public chunksBySite = new Map<string, SiteChunkRecord[]>();
  public createManyCalls: CreateChunkInput[][] = [];

  async hasChunks(siteId: string): Promise<boolean> {
    return (this.chunksBySite.get(siteId)?.length ?? 0) > 0;
  }

  async createMany(chunks: CreateChunkInput[]): Promise<void> {
    this.createManyCalls.push(chunks);
    for (const chunk of chunks) {
      const existing = this.chunksBySite.get(chunk.siteId) ?? [];
      existing.push({ id: `chunk-${existing.length}`, ...chunk });
      this.chunksBySite.set(chunk.siteId, existing);
    }
  }

  async findBySiteIds(siteIds: string[]): Promise<SiteChunkRecord[]> {
    return siteIds.flatMap((id) => this.chunksBySite.get(id) ?? []);
  }

  async deleteBySiteId(siteId: string): Promise<void> {
    this.chunksBySite.delete(siteId);
  }
}

describe('RetrievalService.ensureIndexed', () => {
  const twoChunkMarkdown = `${'a'.repeat(700)}\n\n${'b'.repeat(700)}`;

  it('chunks, embeds, and persists a site that has no chunks yet', async () => {
    const ai = new FakeAiClient([
      [1, 0, 0],
      [0, 1, 0],
    ]);
    const repo = new FakeSiteChunkRepository();
    const service = new RetrievalService(ai, repo);

    await service.ensureIndexed({ id: 'site-1', markdown: twoChunkMarkdown });

    expect(repo.createManyCalls).toHaveLength(1);
    expect(repo.createManyCalls[0]).toHaveLength(2);
    expect(ai.embedCalls[0]?.taskType).toBe('RETRIEVAL_DOCUMENT');
  });

  it('does nothing if the site already has chunks', async () => {
    const ai = new FakeAiClient([[1, 0, 0]]);
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set('site-1', [
      { id: 'existing', siteId: 'site-1', index: 0, content: 'x', embedding: [1, 0, 0] },
    ]);
    const service = new RetrievalService(ai, repo);

    await service.ensureIndexed({ id: 'site-1', markdown: 'New content' });

    expect(repo.createManyCalls).toHaveLength(0);
    expect(ai.embedCalls).toHaveLength(0);
  });

  it('does nothing for markdown that produces no chunks', async () => {
    const ai = new FakeAiClient([]);
    const repo = new FakeSiteChunkRepository();
    const service = new RetrievalService(ai, repo);

    await service.ensureIndexed({ id: 'site-1', markdown: '   ' });

    expect(repo.createManyCalls).toHaveLength(0);
  });

  it('does not persist anything if the embedding count does not match the chunk count', async () => {
    // Simulates a partial/failed embedding batch.
    const ai = new FakeAiClient([[1, 0, 0]]); // only 1 embedding for 2 chunks
    const repo = new FakeSiteChunkRepository();
    const service = new RetrievalService(ai, repo);

    await service.ensureIndexed({ id: 'site-1', markdown: twoChunkMarkdown });

    expect(repo.createManyCalls).toHaveLength(0);
  });
});

describe('RetrievalService.retrieveRelevantChunks', () => {
  it('returns an empty array when the site has no chunks indexed', async () => {
    const ai = new FakeAiClient([[1, 0, 0]]);
    const repo = new FakeSiteChunkRepository();
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1'], 'a question?');
    expect(result).toEqual([]);
  });

  it('returns chunks ranked by similarity to the question, highest first', async () => {
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set('site-1', [
      { id: 'a', siteId: 'site-1', index: 0, content: 'low match', embedding: [0, 1, 0] },
      { id: 'b', siteId: 'site-1', index: 1, content: 'high match', embedding: [1, 0, 0] },
    ]);
    // Question embedding closely matches [1, 0, 0] ("high match").
    const ai = new FakeAiClient([[0.9, 0.1, 0]]);
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1'], 'a question?');

    expect(result[0]?.content).toBe('high match');
  });

  it('filters out chunks below the minimum similarity floor', async () => {
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set('site-1', [
      { id: 'a', siteId: 'site-1', index: 0, content: 'unrelated', embedding: [0, 1, 0] },
    ]);
    // Orthogonal to the chunk's embedding — similarity ~0, well below the floor.
    const ai = new FakeAiClient([[1, 0, 0]]);
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1'], 'a question?');
    expect(result).toEqual([]);
  });

  it('respects the topK limit', async () => {
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set(
      'site-1',
      Array.from({ length: 10 }, (_, i) => ({
        id: `chunk-${i}`,
        siteId: 'site-1',
        index: i,
        content: `chunk ${i}`,
        embedding: [1, 0, 0],
      })),
    );
    const ai = new FakeAiClient([[1, 0, 0]]);
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1'], 'a question?', 3);
    expect(result).toHaveLength(3);
  });

  it('searches across multiple site ids at once', async () => {
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set('site-1', [
      { id: 'a', siteId: 'site-1', index: 0, content: 'from site 1', embedding: [1, 0, 0] },
    ]);
    repo.chunksBySite.set('site-2', [
      { id: 'b', siteId: 'site-2', index: 0, content: 'from site 2', embedding: [1, 0, 0] },
    ]);
    const ai = new FakeAiClient([[1, 0, 0]]);
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1', 'site-2'], 'a question?');
    expect(result.map((r) => r.content).sort()).toEqual(['from site 1', 'from site 2']);
  });

  it('uses RETRIEVAL_QUERY as the task type for the question embedding', async () => {
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set('site-1', [
      { id: 'a', siteId: 'site-1', index: 0, content: 'x', embedding: [1, 0, 0] },
    ]);
    const ai = new FakeAiClient([[1, 0, 0]]);
    const service = new RetrievalService(ai, repo);

    await service.retrieveRelevantChunks(['site-1'], 'a question?');

    expect(ai.embedCalls[0]?.taskType).toBe('RETRIEVAL_QUERY');
  });

  it('returns an empty array if the question embedding call fails', async () => {
    const repo = new FakeSiteChunkRepository();
    repo.chunksBySite.set('site-1', [
      { id: 'a', siteId: 'site-1', index: 0, content: 'x', embedding: [1, 0, 0] },
    ]);
    const ai = new FakeAiClient([]); // embedTexts returns [] on failure
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1'], 'a question?');
    expect(result).toEqual([]);
  });

  it('promotes a strong keyword match over the top cosine-only result — the hybrid rescue case', async () => {
    const repo = new FakeSiteChunkRepository();
    // Deliberately listed with the two "interesting" chunks last, so a
    // BM25 tie among the filler chunks can't accidentally favor 'a' by
    // array-order luck — see the comment on the assertion below for why
    // this specific setup (cosine narrowly favors 'a', but only 'b'
    // shares any vocabulary with the question) is the case hybrid
    // retrieval exists to fix.
    repo.chunksBySite.set('site-1', [
      {
        id: 'c',
        siteId: 'site-1',
        index: 0,
        content: 'Our shipping information is listed on a separate page for customers.',
        embedding: [0.3, 0.95394, 0],
      },
      {
        id: 'd',
        siteId: 'site-1',
        index: 1,
        content: 'Meet the team behind this website and read about our founding story.',
        embedding: [0.25, 0.96825, 0],
      },
      {
        id: 'e',
        siteId: 'site-1',
        index: 2,
        content: 'Frequently asked questions about account settings and login help.',
        embedding: [0.2, 0.9798, 0],
      },
      {
        id: 'b',
        siteId: 'site-1',
        index: 3,
        content: 'Our refund policy refund policy refund covers returns within 30 days.',
        embedding: [0.85, 0.52678, 0],
      },
      {
        id: 'a',
        siteId: 'site-1',
        index: 4,
        content: 'This section covers company history and general background.',
        embedding: [0.9, 0.43589, 0],
      },
    ]);
    const ai = new FakeAiClient([[1, 0, 0]]);
    const service = new RetrievalService(ai, repo);

    const result = await service.retrieveRelevantChunks(['site-1'], 'refund policy', 1);

    // Cosine similarity alone would rank 'a' (0.9) above 'b' (0.85) —
    // hybrid retrieval promotes 'b' instead, because it's the only
    // chunk that actually mentions "refund" or "policy" at all.
    expect(result[0]?.content).toContain('refund policy');
  });
});

it('reuses repeated retrievals but invalidates results for a rebuilt index', async () => {
  const ai = new FakeAiClient([[1, 0]]);
  let revision = 'first';
  const repo = Object.assign(new FakeSiteChunkRepository(), { revision: async () => revision });
  repo.chunksBySite.set('a', [
    { id: '1', siteId: 'a', index: 0, content: 'before', embedding: [1, 0] },
  ]);
  const service = new RetrievalService(ai, repo);
  await service.retrieveRelevantChunks(['a'], 'q');
  expect((await service.retrieveRelevantChunks(['a'], 'q'))[0]?.content).toBe('before');
  expect(ai.embedCalls).toHaveLength(1);
  revision = 'second';
  repo.chunksBySite.set('a', [
    { id: '2', siteId: 'a', index: 0, content: 'after', embedding: [1, 0] },
  ]);
  expect((await service.retrieveRelevantChunks(['a'], 'q'))[0]?.content).toBe('after');
  expect(ai.embedCalls).toHaveLength(2);
});
