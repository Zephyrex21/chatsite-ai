import { validatePublicUrl } from '@/lib/validation/url';
import type { ScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { ScraperError, type ScrapedContent, type ScraperProvider } from './types';

export interface ScrapeResult {
  id: string;
  url: string;
  title: string | null;
  markdown: string;
  wordCount: number;
  fromCache: boolean;
  suggestedQuestions: string[];
}

/**
 * Orchestrates a single "give me this URL as clean content" request:
 * validate -> check cache -> scrape on a miss -> persist -> return.
 *
 * Deliberately framework-agnostic: takes its dependencies as constructor
 * params (a ScraperProvider and a ScrapedSiteRepository) rather than
 * importing Next.js or Prisma directly, so it's fully unit-testable with
 * fakes in place of both.
 */
// A provider instance identifies a credential scope. Never coalesce a
// bring-your-own-key request with a request using the server key.
const inFlight = new WeakMap<ScraperProvider, Map<string, Promise<ScrapeResult>>>();
export class ScrapingService {
  constructor(
    private readonly provider: ScraperProvider,
    private readonly repository: ScrapedSiteRepository,
  ) {}

  async scrapeUrl(rawUrl: string): Promise<ScrapeResult> {
    const validation = validatePublicUrl(rawUrl);
    if (!validation.valid) {
      throw new ScraperError('INVALID_URL', validation.reason);
    }

    const url = validation.normalized;

    const jobs = inFlight.get(this.provider) ?? new Map<string, Promise<ScrapeResult>>();
    inFlight.set(this.provider, jobs);
    const existing = jobs.get(url);
    if (existing) return existing;
    const job = this.load(url);
    jobs.set(url, job);
    try {
      return await job;
    } finally {
      jobs.delete(url);
    }
  }

  private async load(url: string): Promise<ScrapeResult> {
    const cached = await this.repository.findFreshByUrl(url);
    if (cached) {
      return {
        id: cached.id,
        url: cached.url,
        title: cached.title,
        markdown: cached.markdown,
        wordCount: cached.wordCount,
        fromCache: true,
        suggestedQuestions: cached.suggestedQuestions,
      };
    }

    const scraped = await this.provider.scrape(url);

    const saved = await this.repository.upsert({
      url,
      title: scraped.title,
      markdown: scraped.markdown,
      wordCount: scraped.wordCount,
    });

    return {
      id: saved.id,
      url: saved.url,
      title: saved.title,
      markdown: saved.markdown,
      wordCount: saved.wordCount,
      fromCache: false,
      suggestedQuestions: saved.suggestedQuestions,
    };
  }

  /**
   * Persists content that was already fetched by some other path — right
   * now, exclusively a Firecrawl crawl job's per-page results (see
   * CrawlService.syncCrawlProgress) — without spending a second scrape
   * credit. Every full-site crawl page arrives with its markdown already
   * in hand; routing it through scrapeUrl() would call provider.scrape()
   * again on a cache miss and silently double the credit cost of every
   * crawled page. Still validated and cached exactly like a direct
   * scrape, so retrieval/citations can't tell the difference afterward.
   */
  async ingestScrapedContent(content: ScrapedContent): Promise<ScrapeResult> {
    const validation = validatePublicUrl(content.url);
    const url = validation.valid ? validation.normalized : content.url;

    const saved = await this.repository.upsert({
      url,
      title: content.title,
      markdown: content.markdown,
      wordCount: content.wordCount,
    });

    return {
      id: saved.id,
      url: saved.url,
      title: saved.title,
      markdown: saved.markdown,
      wordCount: saved.wordCount,
      fromCache: false,
      suggestedQuestions: saved.suggestedQuestions,
    };
  }
}
