import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { resolveRequestScraperProvider } from '@/lib/services/scraping/resolve-request-scraper';
import { ScraperError } from '@/lib/services/scraping/types';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaCrawlJobRepository } from '@/lib/repositories/crawl-job.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { CrawlService, MAX_CRAWL_PAGES } from '@/lib/services/crawl/crawl.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { expensiveRateLimit } from '@/lib/rate-limit/client';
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
 * Starts a full-site crawl for a session's primary URL — the real
 * async Firecrawl `/v2/crawl` job, deferred out of Phase 6 (see
 * docs/adr-0001-tech-stack.md) and distinct from the synchronous
 * "add related pages" endpoint at /api/chat/session/[sessionId]/sources.
 *
 * Returns the existing job instead of starting a new one if this session
 * already has one in progress — makes a double-click or a retried
 * request idempotent rather than paying for two overlapping crawls.
 */
export async function POST(request: Request) {
  const session = await auth();
  const userId = session?.user?.id ?? null;

  const identifier = resolveRateLimitIdentifier({
    userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(expensiveRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('rate_limit.hit', { route: '/api/crawl', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const sessionId = extractString(body, 'sessionId');
  if (!sessionId) {
    return NextResponse.json({ error: 'A "sessionId" string field is required.' }, { status: 400 });
  }

  try {
    const chatSession = await chatService.getSession(sessionId, userId);

    const existingJob = await crawlJobRepository.findActiveBySession(sessionId);
    if (existingJob) {
      return NextResponse.json({
        jobId: existingJob.id,
        status: existingJob.status,
        pagesLimit: existingJob.pagesLimit,
      });
    }

    const requestAiClient = resolveRequestAiClient(request, defaultAiClient);
    const retrievalService = new RetrievalService(requestAiClient, chunkRepository);
    const scraperProvider = resolveRequestScraperProvider(request, defaultFirecrawlProvider);
    const scrapingService = new ScrapingService(scraperProvider, scrapedSiteRepository);
    const crawlService = new CrawlService(scraperProvider, scrapingService, retrievalService);

    const firecrawlJobId = await crawlService.startFullCrawl(chatSession.site.url);
    const job = await crawlJobRepository.create({
      sessionId,
      rootUrl: chatSession.site.url,
      firecrawlJobId,
      pagesLimit: MAX_CRAWL_PAGES,
    });

    logger.info('crawl.started', { sessionId, jobId: job.id, rootUrl: chatSession.site.url });

    return NextResponse.json({ jobId: job.id, status: job.status, pagesLimit: job.pagesLimit });
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    if (err instanceof ScraperError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    logger.error('crawl.unexpected_error', err, { sessionId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
