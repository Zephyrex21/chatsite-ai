import { describe, it, expect } from 'vitest';
import type { ScrapedSite } from '@prisma/client';
import { RecrawlService } from '@/lib/services/recrawl/recrawl.service';
import type { ScraperProvider, ScrapedContent, CrawlStatus } from '@/lib/services/scraping/types';
import type {
  ScrapedSiteRepository,
  UpsertScrapedSiteInput,
} from '@/lib/repositories/scraped-site.repository';
import type {
  SiteChunkRepository,
  SiteChunkRecord,
} from '@/lib/repositories/site-chunk.repository';
import type { RetrievalService, IndexableSite } from '@/lib/rag/retrieval.service';

function makeSite(overrides: Partial<ScrapedSite> = {}): ScrapedSite {
  return {
    id: 'site-1',
    url: 'https://example.com',
    title: 'Example',
    markdown: '# Example\n\nOriginal content.',
    wordCount: 3,
    suggestedQuestions: [],
    scrapedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    contentChangedAt: null,
    ...overrides,
  };
}

class FakeProvider implements ScraperProvider {
  constructor(private readonly scrapeResult: () => Promise<ScrapedContent>) {}
  async scrape(): Promise<ScrapedContent> {
    return this.scrapeResult();
  }
  async discoverLinks(): Promise<string[]> {
    return [];
  }
  async startCrawl(): Promise<string> {
    return 'unused';
  }
  async getCrawlStatus(): Promise<CrawlStatus> {
    return { status: 'completed', total: 0, completed: 0, pages: [] };
  }
}

class FakeScrapedSiteRepository implements ScrapedSiteRepository {
  public upsertCalls: UpsertScrapedSiteInput[] = [];
  public markContentChangedCalls: string[] = [];

  async findFreshByUrl(): Promise<ScrapedSite | null> {
    return null;
  }
  async upsert(input: UpsertScrapedSiteInput): Promise<ScrapedSite> {
    this.upsertCalls.push(input);
    return makeSite({ ...input });
  }
  async deleteExpired(): Promise<number> {
    return 0;
  }
  async setSuggestedQuestions(): Promise<void> {}
  async findSitesNeedingRecheck(): Promise<ScrapedSite[]> {
    return [];
  }
  async markContentChanged(id: string): Promise<void> {
    this.markContentChangedCalls.push(id);
  }
}

class FakeSiteChunkRepository implements SiteChunkRepository {
  public deleteBySiteIdCalls: string[] = [];
  async hasChunks(): Promise<boolean> {
    return false;
  }
  async createMany(): Promise<void> {}
  async findBySiteIds(): Promise<SiteChunkRecord[]> {
    return [];
  }
  async deleteBySiteId(siteId: string): Promise<void> {
    this.deleteBySiteIdCalls.push(siteId);
  }
}

class FakeRetrievalService {
  public ensureIndexedCalls: IndexableSite[] = [];
  async ensureIndexed(site: IndexableSite): Promise<void> {
    this.ensureIndexedCalls.push(site);
  }
}

describe('RecrawlService.recheckSite', () => {
  it('refreshes the cache but does nothing else when content is unchanged', async () => {
    const provider = new FakeProvider(async () => ({
      url: 'https://example.com',
      title: 'Example',
      markdown: '# Example\n\nOriginal content.', // identical to the stored version
      wordCount: 3,
    }));
    const siteRepository = new FakeScrapedSiteRepository();
    const chunkRepository = new FakeSiteChunkRepository();
    const retrievalService = new FakeRetrievalService();
    const service = new RecrawlService(
      provider,
      siteRepository,
      chunkRepository,
      retrievalService as unknown as RetrievalService,
    );

    const result = await service.recheckSite(makeSite());

    expect(result.changed).toBe(false);
    expect(siteRepository.upsertCalls).toHaveLength(1); // still refreshes the cache/TTL
    expect(siteRepository.markContentChangedCalls).toHaveLength(0);
    expect(chunkRepository.deleteBySiteIdCalls).toHaveLength(0);
    expect(retrievalService.ensureIndexedCalls).toHaveLength(0);
  });

  it('marks changed, clears old chunks, and re-indexes when content differs', async () => {
    const provider = new FakeProvider(async () => ({
      url: 'https://example.com',
      title: 'Example',
      markdown: '# Example\n\nCompletely different content now.',
      wordCount: 4,
    }));
    const siteRepository = new FakeScrapedSiteRepository();
    const chunkRepository = new FakeSiteChunkRepository();
    const retrievalService = new FakeRetrievalService();
    const service = new RecrawlService(
      provider,
      siteRepository,
      chunkRepository,
      retrievalService as unknown as RetrievalService,
    );

    const result = await service.recheckSite(makeSite());

    expect(result.changed).toBe(true);
    expect(siteRepository.markContentChangedCalls).toEqual(['site-1']);
    expect(chunkRepository.deleteBySiteIdCalls).toEqual(['site-1']);
    expect(retrievalService.ensureIndexedCalls).toHaveLength(1);
    expect(retrievalService.ensureIndexedCalls[0]?.markdown).toContain('Completely different');
  });

  it('reports changed: false without touching anything if the scrape itself fails', async () => {
    const provider = new FakeProvider(async () => {
      throw new Error('site unreachable');
    });
    const siteRepository = new FakeScrapedSiteRepository();
    const chunkRepository = new FakeSiteChunkRepository();
    const retrievalService = new FakeRetrievalService();
    const service = new RecrawlService(
      provider,
      siteRepository,
      chunkRepository,
      retrievalService as unknown as RetrievalService,
    );

    const result = await service.recheckSite(makeSite());

    expect(result.changed).toBe(false);
    expect(siteRepository.upsertCalls).toHaveLength(0);
    expect(siteRepository.markContentChangedCalls).toHaveLength(0);
    expect(chunkRepository.deleteBySiteIdCalls).toHaveLength(0);
  });

  it('treats a whitespace-only change as unchanged (delegates to hasContentChanged)', async () => {
    const provider = new FakeProvider(async () => ({
      url: 'https://example.com',
      title: 'Example',
      markdown: '#   Example\n\n\nOriginal   content.',
      wordCount: 3,
    }));
    const siteRepository = new FakeScrapedSiteRepository();
    const chunkRepository = new FakeSiteChunkRepository();
    const retrievalService = new FakeRetrievalService();
    const service = new RecrawlService(
      provider,
      siteRepository,
      chunkRepository,
      retrievalService as unknown as RetrievalService,
    );

    const result = await service.recheckSite(makeSite());

    expect(result.changed).toBe(false);
  });
});
