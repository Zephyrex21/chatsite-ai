import { NextResponse } from 'next/server';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { RecrawlService } from '@/lib/services/recrawl/recrawl.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { logger } from '@/lib/logger';

// Bounds Firecrawl credit spend per run to something a free-tier account
// can sustain daily — see ScrapedSiteRepository.findSitesNeedingRecheck's
// doc comment for which sites are even eligible in the first place.
const MAX_RECHECK_PER_RUN = 20;

/**
 * Tier-2's "change detection", the scheduled half: rechecks the
 * least-recently-checked in-use pages (see
 * ScrapedSiteRepository.findSitesNeedingRecheck) for content changes.
 * Triggered by Vercel Cron on the schedule in vercel.json — same
 * shared-secret auth pattern as purge-expired-sites, and deliberately a
 * separate cron entry/route rather than merged into that one: purging
 * expired cache and detecting content changes are different concerns
 * with different (and independently tunable) schedules and batch sizes.
 *
 * Rechecks sequentially, not in parallel — same reasoning as
 * CrawlService's related-pages discovery: gentler on Firecrawl's rate
 * limits than bursting many concurrent scrapes, at the cost of this run
 * taking longer than a parallel version would.
 */
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get('authorization');

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Not authorized.' }, { status: 401 });
  }

  try {
    const siteRepository = new PrismaScrapedSiteRepository();
    const chunkRepository = new PrismaSiteChunkRepository();
    const firecrawlProvider = new FirecrawlProvider(process.env.FIRECRAWL_API_KEY ?? '');
    const retrievalService = new RetrievalService(
      new GeminiClient(getGeminiApiKey()),
      chunkRepository,
    );
    const recrawlService = new RecrawlService(
      firecrawlProvider,
      siteRepository,
      chunkRepository,
      retrievalService,
    );

    const sites = await siteRepository.findSitesNeedingRecheck(MAX_RECHECK_PER_RUN);

    let changedCount = 0;
    for (const site of sites) {
      const result = await recrawlService.recheckSite(site);
      if (result.changed) changedCount++;
    }

    logger.info('cron.recheck_sites', { checkedCount: sites.length, changedCount });
    return NextResponse.json({ checkedCount: sites.length, changedCount });
  } catch (err) {
    logger.error('cron.recheck_sites_failed', err);
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
