import { describe, it, expect } from 'vitest';
import { CrawlService, MAX_CRAWL_PAGES } from '@/lib/services/crawl/crawl.service';
import type { ScraperProvider, ScrapedContent, CrawlStatus } from '@/lib/services/scraping/types';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import type {
  ScrapedSiteRepository,
  UpsertScrapedSiteInput,
} from '@/lib/repositories/scraped-site.repository';
import type { RetrievalService, IndexableSite } from '@/lib/rag/retrieval.service';

class FakeProvider implements ScraperProvider {
  public discoverLinksCalls: Array<{ url: string; limit: number }> = [];
  public startCrawlCalls: Array<{ url: string; limit: number }> = [];
  public crawlStatusResult: CrawlStatus | (() => Promise<CrawlStatus>) = {
    status: 'completed',
    total: 0,
    completed: 0,
    pages: [],
  };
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

  async startCrawl(url: string, limit: number): Promise<string> {
    this.startCrawlCalls.push({ url, limit });
    return 'fake-job-id';
  }

  async getCrawlStatus(): Promise<CrawlStatus> {
    return typeof this.crawlStatusResult === 'function'
      ? this.crawlStatusResult()
      : this.crawlStatusResult;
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
  async findSitesNeedingRecheck() {
    return [];
  }
  async markContentChanged(): Promise<void> {}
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

describe('CrawlService.startFullCrawl', () => {
  it('starts a crawl via the provider capped at MAX_CRAWL_PAGES and returns the job id', async () => {
    const provider = new FakeProvider([], makeScrapeResult);
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const jobId = await crawlService.startFullCrawl('https://example.com');

    expect(jobId).toBe('fake-job-id');
    expect(provider.startCrawlCalls).toEqual([
      { url: 'https://example.com', limit: MAX_CRAWL_PAGES },
    ]);
  });
});

describe('CrawlService.syncCrawlProgress', () => {
  it('ingests every page in the crawl status and reports progress counts', async () => {
    const provider = new FakeProvider([], makeScrapeResult);
    provider.crawlStatusResult = {
      status: 'scraping',
      total: 5,
      completed: 2,
      pages: [
        { url: 'https://example.com', title: 'Home', markdown: '# Home', wordCount: 1 },
        { url: 'https://example.com/about', title: 'About', markdown: '# About', wordCount: 1 },
      ],
    };
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const progress = await crawlService.syncCrawlProgress('job-1');

    expect(progress.status).toBe('scraping');
    expect(progress.pagesFound).toBe(5);
    expect(progress.pagesScraped).toBe(2);
    expect(progress.indexedSites.map((s) => s.url)).toEqual([
      'https://example.com/',
      'https://example.com/about',
    ]);
    expect(retrievalService.indexedSites).toHaveLength(2);
  });

  it('reports a completed status once Firecrawl finishes', async () => {
    const provider = new FakeProvider([], makeScrapeResult);
    provider.crawlStatusResult = { status: 'completed', total: 3, completed: 3, pages: [] };
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const progress = await crawlService.syncCrawlProgress('job-1');

    expect(progress.status).toBe('completed');
    expect(progress.indexedSites).toEqual([]);
  });

  it('propagates a provider failure rather than swallowing it', async () => {
    const provider = new FakeProvider([], makeScrapeResult);
    provider.crawlStatusResult = () => Promise.reject(new Error('firecrawl unreachable'));
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new FakeRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    await expect(crawlService.syncCrawlProgress('job-1')).rejects.toThrow('firecrawl unreachable');
  });

  it('skips a page that fails to index rather than aborting the whole sync', async () => {
    class PartlyThrowingRetrievalService {
      public indexedSites: IndexableSite[] = [];
      async ensureIndexed(site: IndexableSite): Promise<void> {
        if (site.markdown.includes('Broken')) throw new Error('embedding failed');
        this.indexedSites.push(site);
      }
    }

    const provider = new FakeProvider([], makeScrapeResult);
    provider.crawlStatusResult = {
      status: 'scraping',
      total: 2,
      completed: 2,
      pages: [
        { url: 'https://example.com/broken', title: null, markdown: '# Broken', wordCount: 1 },
        { url: 'https://example.com/fine', title: null, markdown: '# Fine', wordCount: 1 },
      ],
    };
    const scrapingService = new ScrapingService(provider, new FakeScrapedSiteRepository());
    const retrievalService = new PartlyThrowingRetrievalService();
    const crawlService = new CrawlService(
      provider,
      scrapingService,
      retrievalService as unknown as RetrievalService,
    );

    const progress = await crawlService.syncCrawlProgress('job-1');

    expect(progress.indexedSites.map((s) => s.url)).toEqual(['https://example.com/fine']);
  });
});
