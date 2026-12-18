import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { AiError } from '@/lib/ai/types';
import { findExtractionPreset } from '@/lib/ai/extraction-presets';
import { ExtractionService } from '@/lib/services/extraction/extraction.service';
import { expensiveRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const sessionRepository = new PrismaChatSessionRepository();
const chatService = new ChatService(new GeminiClient(getGeminiApiKey()), sessionRepository);
const defaultAiClient = new GeminiClient(getGeminiApiKey());

/**
 * Phase 13's "Extract as data" feature — pulls structured tabular data
 * (a pricing table, a product list, contact info) out of a session's
 * primary page using Gemini's schema-constrained JSON mode, rather than
 * chat. Extracts from the session's primary URL only, not any
 * crawled/related additional sources — keeping "which page" unambiguous
 * for v1 rather than adding a source picker; extracting from an
 * additional source is a natural follow-up if that turns out to matter
 * in practice.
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
    logger.warn('rate_limit.hit', { route: '/api/extract', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }

  const sessionId = extractString(body, 'sessionId');
  const presetId = extractString(body, 'presetId');
  if (!sessionId || !presetId) {
    return NextResponse.json(
      { error: 'Both "sessionId" and "presetId" string fields are required.' },
      { status: 400 },
    );
  }

  const preset = findExtractionPreset(presetId);
  if (!preset) {
    return NextResponse.json(
      { error: `Unknown extraction preset "${presetId}".` },
      { status: 400 },
    );
  }

  try {
    const chatSession = await chatService.getSession(sessionId, userId);
    const requestAiClient = resolveRequestAiClient(request, defaultAiClient);
    const extractionService = new ExtractionService(requestAiClient);

    const result = await extractionService.extract(
      {
        url: chatSession.site.url,
        title: chatSession.site.title,
        markdown: chatSession.site.markdown,
      },
      preset,
    );

    logger.info('extract.completed', { sessionId, presetId, rowCount: result.rows.length });

    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    if (err instanceof AiError) {
      return NextResponse.json({ error: err.message }, { status: 502 });
    }
    logger.error('extract.unexpected_error', err, { sessionId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
