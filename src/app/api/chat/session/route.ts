import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { resolveRequestScraperProvider } from '@/lib/services/scraping/resolve-request-scraper';
import { ScraperError } from '@/lib/services/scraping/types';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { ChatService } from '@/lib/services/chat/chat.service';
import { SuggestionService } from '@/lib/services/suggestions/suggestions.service';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { UsageEventRepository } from '@/lib/repositories/usage-event.repository';
import { expensiveRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const scrapedSiteRepository = new PrismaScrapedSiteRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const defaultFirecrawlProvider = new FirecrawlProvider(process.env.FIRECRAWL_API_KEY ?? '');
const usageEventRepository = new UsageEventRepository();

const chatService = new ChatService(
  new GeminiClient(getGeminiApiKey()),
  new PrismaChatSessionRepository(),
);
const defaultAiClient = new GeminiClient(getGeminiApiKey());

/**
 * Starting a conversation is a compound operation: make sure the site is
 * scraped (reusing the cache from Phase 2), then create a ChatSession
 * linked to it — and linked to the signed-in user, if there is one. This
 * composition lives at the route level rather than inside either service,
 * since neither service should need to know about the other.
 *
 * Signing in is never required here — an anonymous caller still gets a
 * fully working session, just not one that shows up in "my history" later.
 */
export async function POST(request: Request) {
  const session = await auth();
  const userId = session?.user?.id ?? null;

  const identifier = resolveRateLimitIdentifier({
    userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success } = await expensiveRateLimit.limit(identifier);
  if (!success) {
    logger.warn('rate_limit.hit', { route: '/api/chat/session', identifier });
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
    const scraperProvider = resolveRequestScraperProvider(request, defaultFirecrawlProvider);
    const scrapingService = new ScrapingService(scraperProvider, scrapedSiteRepository);

    const site = await scrapingService.scrapeUrl(url);
    void usageEventRepository
      .logFirecrawlScrape(site.fromCache)
      .catch((err) => logger.warn('usage.log_failed', { error: String(err) }));
    const chatSession = await chatService.createSession(site.id, userId);

    // Bring-your-own-key applies to both providers here, not just
    // /api/chat's Gemini-only case — scrapeUrl() above already used
    // whichever Firecrawl key was resolved, and the two calls below are
    // real Gemini calls that should honor the same preference. Neither
    // SuggestionService.getOrGenerate() nor RetrievalService.ensureIndexed()
    // ever throws (both are fail-soft by design), so no extra try/catch
    // is needed at this call site — a failure in either just means fewer
    // suggestion chips or a fallback to the full-page prompt later,
    // never a broken session.
    const requestAiClient = resolveRequestAiClient(request, defaultAiClient);
    const suggestionService = new SuggestionService(requestAiClient, scrapedSiteRepository);
    const retrievalService = new RetrievalService(requestAiClient, chunkRepository);

    const [suggestedQuestions] = await Promise.all([
      suggestionService.getOrGenerate(site),
      retrievalService.ensureIndexed(site),
    ]);

    logger.info('chat_session.created', { sessionId: chatSession.id, url, hasUser: !!userId });

    return NextResponse.json({
      sessionId: chatSession.id,
      site: { url: site.url, title: site.title },
      suggestedQuestions,
    });
  } catch (err) {
    if (err instanceof ScraperError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    logger.error('chat_session.unexpected_error', err, { url });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
