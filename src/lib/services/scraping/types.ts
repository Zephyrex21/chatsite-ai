/**
 * Shared types for the scraping layer. Kept framework-agnostic (no Next.js
 * imports) so the service and provider are unit-testable in isolation.
 */

export interface ScrapedContent {
  /** The canonical URL the content was scraped from (as reported by the provider, when available). */
  url: string;
  title: string | null;
  markdown: string;
  wordCount: number;
}

/**
 * One page's content from a Firecrawl `/v2/crawl` job's results — the
 * same shape as ScrapedContent (a crawl page and a single scrape return
 * identically-shaped data from Firecrawl), kept as a separate type
 * because a crawl page arrives already scraped and must never be run
 * through `scrape()` again (see ScrapingService.ingestScrapedContent's
 * doc comment for why that matters).
 */
export type CrawlPageResult = ScrapedContent;

export type CrawlJobState = 'scraping' | 'completed' | 'failed';

export interface CrawlStatus {
  status: CrawlJobState;
  /** Total pages Firecrawl has discovered for this job (capped by the limit it was started with). */
  total: number;
  /** How many of those pages Firecrawl has finished scraping so far. */
  completed: number;
  /** Every page scraped so far — cumulative across polls, not just new-since-last-check. */
  pages: CrawlPageResult[];
}

export type ScraperErrorCode =
  | 'INVALID_URL'
  | 'UNREACHABLE'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'INSUFFICIENT_CREDITS'
  | 'UPSTREAM_ERROR';

/**
 * A typed, catchable error for every way a scrape can fail. Route handlers
 * map `code` to an appropriate HTTP status rather than leaking raw
 * provider errors to the client.
 */
export class ScraperError extends Error {
  readonly code: ScraperErrorCode;
  readonly cause?: unknown;

  constructor(code: ScraperErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'ScraperError';
    this.code = code;
    this.cause = cause;
  }
}

/**
 * Anything that can turn a URL into scraped content. Firecrawl is the only
 * implementation today, but swapping providers later (or adding a
 * self-hosted fallback) only means writing a new class against this
 * interface — the service and its tests don't change.
 */
export interface ScraperProvider {
  scrape(url: string): Promise<ScrapedContent>;
  /**
   * Discovers up to `limit` same-domain links from a page, for
   * "whole-site chat". Never throws — see FirecrawlProvider's
   * implementation for why an empty array is the correct response to any
   * failure here, not an error.
   */
  discoverLinks(url: string, limit: number): Promise<string[]>;
  /**
   * Starts a real Firecrawl `/v2/crawl` job (fully async, unlike
   * scrape/discoverLinks) and returns Firecrawl's job id to poll later.
   * Throws ScraperError on failure — starting a crawl is a deliberate,
   * user-initiated action, so (unlike discoverLinks) a failure here
   * should surface, not silently degrade.
   */
  startCrawl(url: string, limit: number): Promise<string>;
  /**
   * Polls a previously-started crawl job. Throws ScraperError on a
   * genuine failure to reach Firecrawl or parse its response — the
   * caller (CrawlService.syncCrawlProgress) is a polling loop that can
   * tolerate one failed check and simply try again next interval, so
   * this doesn't need discoverLinks' fail-soft "return empty" approach.
   */
  getCrawlStatus(jobId: string): Promise<CrawlStatus>;
}
