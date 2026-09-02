import type { ScrapedSite } from '@prisma/client';
import type { ScraperProvider } from '@/lib/services/scraping/types';
import type { ScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import type { SiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import type { RetrievalService } from '@/lib/rag/retrieval.service';
import { hasContentChanged } from './diff';

export interface RecheckResult {
  siteId: string;
  url: string;
  changed: boolean;
}

/**
 * Tier-2's "change detection": re-scrapes an already-cached page and
 * checks whether its content has genuinely changed since it was last
 * indexed. Driven by `GET /api/cron/recheck-sites` on a schedule (see
 * vercel.json) — this class itself has no scheduling logic, just the
 * "recheck one site" operation the cron route loops over.
 */
export class RecrawlService {
  constructor(
    private readonly provider: ScraperProvider,
    private readonly siteRepository: ScrapedSiteRepository,
    private readonly chunkRepository: SiteChunkRepository,
    private readonly retrievalService: RetrievalService,
  ) {}

  /**
   * Never throws: a recheck is a best-effort background operation over
   * potentially dozens of sites in one cron run, and one site's scrape
   * failing (a 404 now, a temporarily-down server, a Firecrawl hiccup)
   * shouldn't abort the rest of the batch or need special handling by
   * the cron route — it's reported as `changed: false` and the next
   * scheduled recheck simply tries again.
   */
  async recheckSite(site: ScrapedSite): Promise<RecheckResult> {
    let fresh;
    try {
      fresh = await this.provider.scrape(site.url);
    } catch {
      return { siteId: site.id, url: site.url, changed: false };
    }

    const changed = hasContentChanged(site.markdown, fresh.markdown);

    // Refreshes the cache (title/markdown/wordCount/scrapedAt/expiresAt)
    // via the same upsert() every other scrape path uses, whether or
    // not the content actually changed — "we checked, still current" is
    // itself worth recording via the bumped scrapedAt/expiresAt, exactly
    // like a direct re-scrape would.
    const updated = await this.siteRepository.upsert({
      url: site.url,
      title: fresh.title,
      markdown: fresh.markdown,
      wordCount: fresh.wordCount,
    });

    if (!changed) {
      return { siteId: updated.id, url: updated.url, changed: false };
    }

    await this.siteRepository.markContentChanged(updated.id, new Date());
    // The old chunks were embedded against markdown that no longer
    // matches this site's current content — clear them so ensureIndexed
    // (which only (re)indexes a site with *no* chunks) actually rebuilds
    // them from the fresh markdown, rather than leaving retrieval
    // permanently searching stale content.
    await this.chunkRepository.deleteBySiteId(updated.id);
    await this.retrievalService.ensureIndexed({ id: updated.id, markdown: updated.markdown });

    return { siteId: updated.id, url: updated.url, changed: true };
  }
}
