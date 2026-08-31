import type { ScraperProvider } from '@/lib/services/scraping/types';
import type { ScrapingService, ScrapeResult } from '@/lib/services/scraping/scraping.service';
import type { RetrievalService } from '@/lib/rag/retrieval.service';

// Capped deliberately small: each additional page costs a Firecrawl scrape
// plus a batch of embedding calls, and this is a synchronous request a
// person is waiting on — not an async background job. 4 extra pages is
// enough to meaningfully broaden "whole-site chat" without turning "add
// related pages" into a slow, unpredictable operation.
const MAX_ADDITIONAL_PAGES = 4;
// Firecrawl's /v2/map often returns more links than are actually useful
// (nav/footer boilerplate pages, etc.) — over-fetching past the final cap
// leaves enough candidates to still hit MAX_ADDITIONAL_PAGES after
// filtering out anything already in the session.
const DISCOVERY_OVER_FETCH_FACTOR = 3;

// A real /v2/crawl job (see startFullCrawl/syncCrawlProgress below) has
// no per-request latency ceiling the way the synchronous methods above
// do — it's a background job the person can watch progress on — so this
// cap exists purely to bound Firecrawl credit spend per crawl to
// something a portfolio project's free-tier account can sustain, not to
// bound how long a single request takes.
export const MAX_CRAWL_PAGES = 20;

export interface CrawlProgress {
  status: 'scraping' | 'completed' | 'failed';
  /** Firecrawl's total discovered-so-far count, for "X/Y pages" progress UI. */
  pagesFound: number;
  /** Firecrawl's completed-so-far count. */
  pagesScraped: number;
  /** Every page successfully ingested+indexed this sync — safe to link to a session even on a repeat call, since addSource is an upsert. */
  indexedSites: ScrapeResult[];
}

/**
 * Orchestrates two related but distinct "whole-site chat" features:
 *
 * 1. discoverAndIndexRelatedPages — Phase 6's synchronous "add a few
 *    related pages" (Firecrawl's /v2/map), unchanged below.
 * 2. startFullCrawl / syncCrawlProgress — the real async full-site crawl
 *    (Firecrawl's /v2/crawl) deferred out of Phase 6 (see
 *    docs/adr-0001-tech-stack.md) and now built as its own feature.
 *
 * Both reuse ScrapingService's per-URL cache and RetrievalService's
 * per-site chunk cache, so a page already known from an earlier session
 * or an earlier "add related pages" call costs nothing extra here.
 */
export class CrawlService {
  constructor(
    private readonly provider: ScraperProvider,
    private readonly scrapingService: ScrapingService,
    private readonly retrievalService: RetrievalService,
  ) {}

  async discoverAndIndexRelatedPages(
    startUrl: string,
    alreadyIncludedUrls: string[],
  ): Promise<ScrapeResult[]> {
    const discovered = await this.provider.discoverLinks(
      startUrl,
      MAX_ADDITIONAL_PAGES * DISCOVERY_OVER_FETCH_FACTOR,
    );

    const excluded = new Set(alreadyIncludedUrls);
    const candidates = discovered
      .filter((url) => !excluded.has(url))
      .slice(0, MAX_ADDITIONAL_PAGES);

    const results: ScrapeResult[] = [];
    for (const url of candidates) {
      try {
        const site = await this.scrapingService.scrapeUrl(url);
        await this.retrievalService.ensureIndexed(site);
        results.push(site);
      } catch {
        // One page failing to scrape (a 404, a page Firecrawl can't
        // render, whatever) shouldn't abort the whole batch — skip it
        // and keep going with the rest of the candidates.
      }
    }
    return results;
  }

  /** Starts a Firecrawl crawl job for the given root URL. Returns Firecrawl's job id to store and poll. */
  async startFullCrawl(rootUrl: string): Promise<string> {
    return this.provider.startCrawl(rootUrl, MAX_CRAWL_PAGES);
  }

  /**
   * Re-checks a crawl job's status and ingests whatever pages have
   * completed so far. Safe to call repeatedly on the same job (each
   * client poll calls this) — Firecrawl's status response is cumulative,
   * and ScrapingService.ingestScrapedContent + RetrievalService's own
   * per-site caching make re-processing an already-seen page a cheap
   * no-op rather than wasted work.
   *
   * Propagates a ScraperError if Firecrawl itself can't be reached or
   * returns something unparseable — deliberately not swallowed here,
   * since inventing a fallback progress value would either fabricate
   * fake numbers or silently reset real ones. The caller (the polling
   * route) catches this and just serves the job's last-known stored
   * state, so one flaky poll degrades to "no update this round" rather
   * than surfacing as an error to someone watching a progress bar.
   */
  async syncCrawlProgress(firecrawlJobId: string): Promise<CrawlProgress> {
    const status = await this.provider.getCrawlStatus(firecrawlJobId);

    const indexedSites: ScrapeResult[] = [];
    for (const page of status.pages) {
      try {
        const site = await this.scrapingService.ingestScrapedContent(page);
        await this.retrievalService.ensureIndexed(site);
        indexedSites.push(site);
      } catch {
        // One page failing to index shouldn't fail the whole sync — it
        // simply won't be linked to the session yet; a later poll (once
        // whatever caused this fails intermittently, like an embedding
        // API hiccup) can pick it up again since it's still in
        // Firecrawl's cumulative `data` list.
      }
    }

    return {
      status: status.status,
      pagesFound: status.total,
      pagesScraped: status.completed,
      indexedSites,
    };
  }
}
