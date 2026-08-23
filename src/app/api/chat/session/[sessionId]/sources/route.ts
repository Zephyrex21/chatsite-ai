import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { ScrapingService } from '@/lib/services/scraping/scraping.service';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { CrawlService } from '@/lib/services/crawl/crawl.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { expensiveRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const sessionRepository = new PrismaChatSessionRepository();
const scrapedSiteRepository = new PrismaScrapedSiteRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const firecrawlProvider = new FirecrawlProvider(process.env.FIRECRAWL_API_KEY ?? '');
const scrapingService = new ScrapingService(firecrawlProvider, scrapedSiteRepository);

const chatService = new ChatService(new GeminiClient(getGeminiApiKey()), sessionRepository);
const defaultAiClient = new GeminiClient(getGeminiApiKey());

/**
 * "Whole-site chat": discovers a handful of same-domain pages related to
 * this session's primary URL, scrapes and indexes them, and links them to
 * the session so subsequent /api/chat questions retrieve across all of
 * them, not just the original page.
 *
 * Ownership-checked the same way every other session-mutating endpoint
 * is (via ChatService, which enforces it centrally) — see
 * docs/security-checklist.md for the guest-vs-signed-in reasoning that
 * applies here too.
 *
 * Uses expensiveRateLimit, not the lighter apiRateLimit other session
 * routes use — this triggers real scraping and embedding calls per
 * related page, the same cost profile as starting a new session.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;

  const session = await auth();
  const userId = session?.user?.id ?? null;
  const identifier = resolveRateLimitIdentifier({
    userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success } = await expensiveRateLimit.limit(identifier);
  if (!success) {
    logger.warn('rate_limit.hit', { route: '/api/chat/session/[sessionId]/sources', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  try {
    const chatSession = await chatService.getSession(sessionId, userId);

    const alreadyIncludedUrls = [
      chatSession.site.url,
      ...chatSession.additionalSources.map((s) => s.site.url),
    ];

    const requestAiClient = resolveRequestAiClient(request, defaultAiClient);
    const retrievalService = new RetrievalService(requestAiClient, chunkRepository);
    const crawlService = new CrawlService(firecrawlProvider, scrapingService, retrievalService);

    const addedSites = await crawlService.discoverAndIndexRelatedPages(
      chatSession.site.url,
      alreadyIncludedUrls,
    );

    for (const site of addedSites) {
      await chatService.addSource(sessionId, site.id, userId);
    }

    logger.info('chat_session.sources_added', {
      sessionId,
      addedCount: addedSites.length,
    });

    return NextResponse.json({
      added: addedSites.map((site) => ({ url: site.url, title: site.title })),
      totalSources: alreadyIncludedUrls.length + addedSites.length,
    });
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    logger.error('chat_session.sources_unexpected_error', err, { sessionId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
