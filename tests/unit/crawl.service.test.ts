import { describe, it, expect } from 'vitest';
import { CrawlService } from '@/lib/services/crawl/crawl.service';
import type { ScraperProvider, ScrapedContent } from '@/lib/services/scraping/types';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import type {
  ScrapedSiteRepository,
  UpsertScrapedSiteInput,
} from '@/lib/repositories/scraped-site.repository';
import type { RetrievalService, IndexableSite } from '@/lib/rag/retrieval.service';

class FakeProvider implements ScraperProvider {
  public discoverLinksCalls: Array<{ url: string; limit: number }> = [];
  constructor(
    private readonly links: string[],
    private readonly scrapeResult: (url: string) => Promise<ScrapedContent>,
  ) {}

  async scrape(url: string): Promise<ScrapedContent> {
    return this.scrapeResult(url);
  }

  async discoverLinks(url: string, limit: number): Promise<string[]> {
    this.discoverLinksCalls.push({ url, limit });
    return this.links;
  }
}

class FakeScrapedSiteRepository implements ScrapedSiteRepository {
  private store = new Map<string, UpsertScrapedSiteInput & { id: string }>();

  async findFreshByUrl() {
    return null;
  }
  async upsert(input: UpsertScrapedSiteInput) {
    const site = {
      ...input,
      id: `id-${this.store.size}`,
      expiresAt: new Date(Date.now() + 60_000),
      suggestedQuestions: [],
    };
    this.store.set(input.url, site);
    return site as unknown as Awaited<ReturnType<ScrapedSiteRepository['upsert']>>;
  }
  async deleteExpired() {
    return 0;
  }
  async setSuggestedQuestions(): Promise<void> {}
}

class FakeRetrievalService {
  public indexedSites: IndexableSite[] = [];
  async ensureIndexed(site: IndexableSite): Promise<void> {
    this.indexedSites.push(site);
  }
}

function makeScrapeResult(url: string): Promise<ScrapedContent> {
  return Promise.resolve({
    url,
    title: `Title for ${url}`,
    markdown: `Content for ${url}`,
    wordCount: 3,
  });
}

describe('CrawlService', () => {
  it('discovers, scrapes, and indexes related pages', async () => {
    const provider = new FakeProvider(
      ['https://example.com/about', 'https://example.com/pricing'],
      makeScrapeResult,
    );
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const result = await crawlService.discoverAndIndexRelatedPages('https://example.com', [
      'https://example.com',
    ]);

    expect(result.map((r) => r.url).sort()).toEqual([
      'https://example.com/about',
      'https://example.com/pricing',
    ]);
    expect(retrievalService.indexedSites).toHaveLength(2);
  });

  it('excludes URLs already included in the session', async () => {
    const provider = new FakeProvider(
      ['https://example.com/about', 'https://example.com/pricing'],
      makeScrapeResult,
    );
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const result = await crawlService.discoverAndIndexRelatedPages('https://example.com', [
      'https://example.com',
      'https://example.com/about',
    ]);

    expect(result.map((r) => r.url)).toEqual(['https://example.com/pricing']);
  });

  it('caps the number of additional pages added', async () => {
    const manyLinks = Array.from({ length: 10 }, (_, i) => `https://example.com/page-${i}`);
    const provider = new FakeProvider(manyLinks, makeScrapeResult);
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const result = await crawlService.discoverAndIndexRelatedPages('https://example.com', [
      'https://example.com',
    ]);

    expect(result.length).toBeLessThanOrEqual(4);
  });

  it('skips a page that fails to scrape rather than aborting the whole batch', async () => {
    const provider = new FakeProvider(
      ['https://example.com/broken', 'https://example.com/fine'],
      (url) =>
        url.includes('broken') ? Promise.reject(new Error('scrape failed')) : makeScrapeResult(url),
    );
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const result = await crawlService.discoverAndIndexRelatedPages('https://example.com', [
      'https://example.com',
    ]);

    expect(result.map((r) => r.url)).toEqual(['https://example.com/fine']);
  });

  it('returns an empty array when discovery finds nothing new', async () => {
    const provider = new FakeProvider([], makeScrapeResult);
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const result = await crawlService.discoverAndIndexRelatedPages('https://example.com', [
      'https://example.com',
    ]);

    expect(result).toEqual([]);
  });
});
