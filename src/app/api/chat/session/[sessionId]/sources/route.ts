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
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { CrawlService } from '@/lib/services/crawl/crawl.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { expensiveRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

// A total cap across BOTH discovery and compare-mode additions —
// without one, repeatedly calling this endpoint (whether via "Add
// related pages" or one compare-mode URL at a time) could grow a
// session's retrieval scope unboundedly, linearly increasing the cost
// of every subsequent question asked in it.
const MAX_TOTAL_SOURCES = 25;

const sessionRepository = new PrismaChatSessionRepository();
const scrapedSiteRepository = new PrismaScrapedSiteRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const defaultFirecrawlProvider = new FirecrawlProvider(process.env.FIRECRAWL_API_KEY ?? '');

const chatService = new ChatService(new GeminiClient(getGeminiApiKey()), sessionRepository);
const defaultAiClient = new GeminiClient(getGeminiApiKey());

/**
 * "Whole-site chat" and "compare mode" both live here, since both are
 * really the same operation — link another scraped page to this
 * session so /api/chat questions retrieve across it too — with
 * different ways of picking *which* page:
 *
 * - No body / empty body: auto-discovery, same-domain related pages
 *   (Phase 6's original "Add related pages").
 * - `{ "url": "..." }`: a specific, caller-chosen URL, on any domain —
 *   this is "compare mode" (chat span two totally unrelated pages, e.g.
 *   a competitor's pricing page against your own).
 *
 * Ownership-checked the same way every other session-mutating endpoint
 * is (via ChatService, which enforces it centrally) — see
 * docs/security-checklist.md for the guest-vs-signed-in reasoning that
 * applies here too.
 *
 * Uses expensiveRateLimit, not the lighter apiRateLimit other session
 * routes use — this triggers real scraping and embedding calls, the
 * same cost profile as starting a new session.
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
  const { success, unavailable } = await checkBudget(expensiveRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('rate_limit.hit', { route: '/api/chat/session/[sessionId]/sources', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  let requestedUrl: string | null = null;
  try {
    const body: unknown = await request.json();
    if (typeof body === 'object' && body !== null && 'url' in body) {
      const value = (body as Record<string, unknown>).url;
      if (typeof value === 'string' && value.trim().length > 0) {
        requestedUrl = value;
      }
    }
  } catch {
    // No body, or not JSON — that's the normal discovery-mode request
    // (the frontend's "Add related pages" sends no body at all), not an
    // error worth rejecting the request over.
  }

  try {
    const chatSession = await chatService.getSession(sessionId, userId);

    const alreadyIncludedUrls = [
      chatSession.site.url,
      ...chatSession.additionalSources.map((s) => s.site.url),
    ];

    if (alreadyIncludedUrls.length >= MAX_TOTAL_SOURCES) {
      return NextResponse.json(
        { error: `This chat already has the maximum of ${MAX_TOTAL_SOURCES} linked pages.` },
        { status: 400 },
      );
    }

    const requestAiClient = resolveRequestAiClient(request, defaultAiClient);
    const retrievalService = new RetrievalService(requestAiClient, chunkRepository);
    const scraperProvider = resolveRequestScraperProvider(request, defaultFirecrawlProvider);
    const scrapingService = new ScrapingService(scraperProvider, scrapedSiteRepository);

    if (requestedUrl) {
      if (alreadyIncludedUrls.includes(requestedUrl)) {
        return NextResponse.json(
          { error: 'That page is already part of this chat.' },
          { status: 400 },
        );
      }

      const site = await scrapingService.scrapeUrl(requestedUrl);
      await retrievalService.ensureIndexed(site);
      await chatService.addSource(sessionId, site.id, userId);

      logger.info('chat_session.compare_source_added', { sessionId, url: site.url });

      return NextResponse.json({
        added: [{ url: site.url, title: site.title }],
        totalSources: alreadyIncludedUrls.length + 1,
      });
    }

    const crawlService = new CrawlService(scraperProvider, scrapingService, retrievalService);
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
    if (err instanceof ScraperError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 502 });
    }
    logger.error('chat_session.sources_unexpected_error', err, { sessionId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
