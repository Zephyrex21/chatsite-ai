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

/**
 * Orchestrates "whole-site chat": discover a handful of same-domain pages
 * related to a session's primary URL, scrape and index each one (reusing
 * ScrapingService's existing per-URL cache and RetrievalService's
 * per-site chunk cache — a page already known from an earlier session
 * costs nothing extra here), and hand back which ones actually succeeded
 * for the caller to link to the session.
 *
 * Scrapes sequentially rather than in parallel — deliberately gentler on
 * Firecrawl's rate limits than bursting several concurrent requests, at
 * the cost of this taking a few seconds longer than the parallel version
 * would.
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
}
