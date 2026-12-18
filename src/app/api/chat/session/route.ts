import { starterQuestions } from '@/lib/starter-questions';
import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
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
  const { success, unavailable } = await checkBudget(expensiveRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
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

  const address = url;
  async function prepare(emit?: (event: object) => void) {
    const provider = resolveRequestScraperProvider(request, defaultFirecrawlProvider);
    const scraper = new ScrapingService(provider, scrapedSiteRepository);
    emit?.({ stage: 'reading' });
    const site = await scraper.scrapeUrl(address);
    request.signal.throwIfAborted();
    emit?.({ stage: 'indexing', cached: site.fromCache, words: site.wordCount });
    void usageEventRepository
      .logFirecrawlScrape(site.fromCache)
      .catch((err) => logger.warn('usage.log_failed', { error: String(err) }));
    const ai = resolveRequestAiClient(request, defaultAiClient);
    const questions = new SuggestionService(ai, scrapedSiteRepository)
      .getOrGenerate(site)
      .catch(() => []);
    await new RetrievalService(ai, chunkRepository)
      .ensureIndexed(site)
      .catch(() => logger.warn('index.unavailable'));
    request.signal.throwIfAborted();
    emit?.({ stage: 'opening' });
    const chat = await chatService.createSession(site.id, userId);
    logger.info('chat_session.created', { sessionId: chat.id, hasUser: !!userId });
    const payload = { sessionId: chat.id, site: { url: site.url, title: site.title } };
    // Hand off the session immediately. Suggestions can still be running.
    emit?.({ chat: { ...payload, suggestedQuestions: site.suggestedQuestions } });
    const generated = await questions;
    const suggestedQuestions = generated.length
      ? generated
      : starterQuestions(site.markdown, site.title);
    emit?.({ questions: suggestedQuestions });
    return { ...payload, suggestedQuestions };
  }
  function describe(err: unknown) {
    if (err instanceof ScraperError) return { error: err.message, code: err.code };
    logger.error('chat_session.unexpected_error', err);
    return { error: 'Could not prepare this page. Please try again.' };
  }
  if (request.headers.get('accept')?.includes('application/x-ndjson')) {
    const encoder = new TextEncoder();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        function emit(event: object) {
          if (!cancelled) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        }
        try {
          await prepare(emit);
        } catch (err) {
          if (!cancelled && !request.signal.aborted) emit(describe(err));
        } finally {
          if (!cancelled) controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'private, no-store, no-transform',
        'X-Accel-Buffering': 'no',
        Vary: 'Accept',
      },
    });
  }
  try {
    return NextResponse.json(await prepare());
  } catch (err) {
    return NextResponse.json(describe(err), { status: err instanceof ScraperError ? 502 : 500 });
  }
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
