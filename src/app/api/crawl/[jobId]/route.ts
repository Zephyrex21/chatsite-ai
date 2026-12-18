import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { resolveRequestScraperProvider } from '@/lib/services/scraping/resolve-request-scraper';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaCrawlJobRepository } from '@/lib/repositories/crawl-job.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { CrawlService } from '@/lib/services/crawl/crawl.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { crawlPollRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const sessionRepository = new PrismaChatSessionRepository();
const scrapedSiteRepository = new PrismaScrapedSiteRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const crawlJobRepository = new PrismaCrawlJobRepository();
const defaultFirecrawlProvider = new FirecrawlProvider(process.env.FIRECRAWL_API_KEY ?? '');

const chatService = new ChatService(new GeminiClient(getGeminiApiKey()), sessionRepository);
const defaultAiClient = new GeminiClient(getGeminiApiKey());

/**
 * Polled by the client every few seconds while a crawl runs. Besides
 * reporting status, this is also where newly-completed pages actually
 * get ingested and linked to the session — see CrawlService's doc
 * comment on why a pull-based design (no background worker) is the
 * right fit for this app's serverless deployment.
 *
 * Once a job reaches `completed` or `failed`, this stops calling
 * Firecrawl at all and just serves the stored row — no reason to keep
 * paying a status-check request for a job that's already done.
 */
export async function GET(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;

  const session = await auth();
  const userId = session?.user?.id ?? null;
  const identifier = resolveRateLimitIdentifier({
    userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(crawlPollRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('rate_limit.hit', { route: '/api/crawl/[jobId]', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  const job = await crawlJobRepository.findById(jobId);
  if (!job) {
    return NextResponse.json({ error: `No crawl job found for id "${jobId}".` }, { status: 404 });
  }

  try {
    // Ownership is the session's, not the job's — same check every other
    // session-scoped endpoint uses, reused here via ChatService rather
    // than duplicating the guest-vs-signed-in logic.
    await chatService.getSession(job.sessionId, userId);
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    throw err;
  }

  if (job.status === 'completed' || job.status === 'failed') {
    return NextResponse.json({
      jobId: job.id,
      status: job.status,
      pagesFound: job.pagesFound,
      pagesScraped: job.pagesScraped,
      pagesLimit: job.pagesLimit,
      addedSources: [],
    });
  }

  try {
    const requestAiClient = resolveRequestAiClient(request, defaultAiClient);
    const retrievalService = new RetrievalService(requestAiClient, chunkRepository);
    const scraperProvider = resolveRequestScraperProvider(request, defaultFirecrawlProvider);
    const scrapingService = new ScrapingService(scraperProvider, scrapedSiteRepository);
    const crawlService = new CrawlService(scraperProvider, scrapingService, retrievalService);

    const progress = await crawlService.syncCrawlProgress(job.firecrawlJobId);

    for (const site of progress.indexedSites) {
      await chatService.addSource(job.sessionId, site.id, userId);
    }

    const updated = await crawlJobRepository.updateProgress(job.id, {
      status: progress.status,
      pagesFound: progress.pagesFound,
      pagesScraped: progress.pagesScraped,
      errorMessage:
        progress.status === 'failed' ? 'The crawl did not complete successfully.' : null,
    });

    logger.info('crawl.polled', {
      jobId: job.id,
      status: updated.status,
      pagesScraped: updated.pagesScraped,
    });

    return NextResponse.json({
      jobId: updated.id,
      status: updated.status,
      pagesFound: updated.pagesFound,
      pagesScraped: updated.pagesScraped,
      pagesLimit: updated.pagesLimit,
      addedSources: progress.indexedSites.map((site) => ({ url: site.url, title: site.title })),
    });
  } catch (err) {
    // A poll that fails to reach Firecrawl (network hiccup, transient
    // rate limit) shouldn't corrupt the stored progress or surface as an
    // error to someone watching a progress bar — serve the last-known
    // state as-is; the client's next poll in a few seconds tries again.
    logger.warn('crawl.poll_failed', {
      jobId: job.id,
      error: err instanceof Error ? err.message : err,
    });
    return NextResponse.json({
      jobId: job.id,
      status: job.status,
      pagesFound: job.pagesFound,
      pagesScraped: job.pagesScraped,
      pagesLimit: job.pagesLimit,
      addedSources: [],
    });
  }
}
