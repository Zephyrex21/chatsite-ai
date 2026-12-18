import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-keys/authenticate-request';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { ScraperError, type ScraperErrorCode } from '@/lib/services/scraping/types';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { UsageEventRepository } from '@/lib/repositories/usage-event.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { apiKeyRateLimit } from '@/lib/rate-limit/client';
import { logger } from '@/lib/logger';

const scrapedSiteRepository = new PrismaScrapedSiteRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const sessionRepository = new PrismaChatSessionRepository();
const usageEventRepository = new UsageEventRepository();
const firecrawlProvider = new FirecrawlProvider(process.env.FIRECRAWL_API_KEY ?? '');
const scrapingService = new ScrapingService(firecrawlProvider, scrapedSiteRepository);
const geminiClient = new GeminiClient(getGeminiApiKey());
const retrievalService = new RetrievalService(geminiClient, chunkRepository);
const chatService = new ChatService(geminiClient, sessionRepository, retrievalService);

/**
 * Tier 3's public developer API, v1. `POST /api/v1/sessions` creates a
 * session exactly the way the web app's homepage does (scrape ->
 * ensureIndexed -> createSession) — no special "API-only" path, so a
 * session created here behaves identically to one created through the
 * UI, including showing up in the owner's own sidebar afterward.
 *
 * Always uses this server's own Gemini/Firecrawl credentials (no
 * bring-your-own-key support here, unlike the web app) — a developer's
 * whole reason to call this API is to use ChatSite's pipeline, not to
 * bring their own AI provider and just want the scraping/RAG plumbing.
 */
export async function POST(request: Request) {
  const userId = await authenticateApiRequest(request);
  if (!userId) {
    return NextResponse.json({ error: 'Invalid or missing API key.' }, { status: 401 });
  }

  const { success, unavailable } = await checkBudget(apiKeyRateLimit, userId);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('api_v1.rate_limit_hit', { route: '/api/v1/sessions', userId });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const url = extractString(body, 'url');
  if (!url) {
    return NextResponse.json({ error: 'A "url" string field is required.' }, { status: 400 });
  }

  try {
    const site = await scrapingService.scrapeUrl(url);
    void usageEventRepository
      .logFirecrawlScrape(site.fromCache)
      .catch((err) => logger.warn('usage.log_failed', { error: String(err) }));
    await retrievalService.ensureIndexed(site);
    const chatSession = await chatService.createSession(site.id, userId);

    logger.info('api_v1.session_created', { sessionId: chatSession.id, userId });

    return NextResponse.json(
      {
        sessionId: chatSession.id,
        site: { url: site.url, title: site.title },
      },
      { status: 201 },
    );
  } catch (err) {
    if (err instanceof ScraperError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: statusForScraperError(err.code) },
      );
    }
    logger.error('api_v1.sessions_unexpected_error', err, { userId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function statusForScraperError(code: ScraperErrorCode): number {
  switch (code) {
    case 'INVALID_URL':
      return 400;
    case 'RATE_LIMITED':
      return 429;
    case 'TIMEOUT':
      return 504;
    case 'INSUFFICIENT_CREDITS':
      return 402;
    case 'UNREACHABLE':
    case 'UPSTREAM_ERROR':
    default:
      return 502;
  }
}
