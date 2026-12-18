import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-keys/authenticate-request';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError, type ChatErrorCode } from '@/lib/services/chat/types';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { UsageEventRepository } from '@/lib/repositories/usage-event.repository';
import { estimateTokens } from '@/lib/usage/estimate-tokens';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { apiKeyRateLimit } from '@/lib/rate-limit/client';
import { logger } from '@/lib/logger';

const sessionRepository = new PrismaChatSessionRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const usageEventRepository = new UsageEventRepository();
const geminiClient = new GeminiClient(getGeminiApiKey());
const chatService = new ChatService(
  geminiClient,
  sessionRepository,
  new RetrievalService(geminiClient, chunkRepository),
);

/**
 * Asks a question in a session created via the API — same
 * ChatService.ask() the web app's own /api/chat route calls, same
 * streaming-plain-text-with-a-trailing-citation-payload wire format, so
 * an API client gets identical behavior (RAG, citations, persisted
 * history) to a browser session. Persisted exactly like a web-created
 * message would be (unlike the widget's ask flow, which never persists
 * anything) — a session created via the API is a normal, durable
 * ChatSession, not the widget's ephemeral model.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const userId = await authenticateApiRequest(request);
  if (!userId) {
    return NextResponse.json({ error: 'Invalid or missing API key.' }, { status: 401 });
  }

  const { success, unavailable } = await checkBudget(apiKeyRateLimit, userId);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('api_v1.rate_limit_hit', {
      route: '/api/v1/sessions/[sessionId]/messages',
      userId,
    });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const question = extractString(body, 'question');
  if (!question) {
    return NextResponse.json({ error: 'A "question" string field is required.' }, { status: 400 });
  }

  const generator = chatService.ask(sessionId, question, userId);

  // Prime the generator before returning a streaming Response, so a
  // session-lookup or immediate-AI failure becomes a real HTTP error
  // status rather than a 200 stream whose body is silently an error
  // message — same reasoning as the web app's /api/chat route.
  let first: IteratorResult<string>;
  try {
    first = await generator.next();
  } catch (err) {
    if (err instanceof ChatError) {
      logger.warn('api_v1.ask_failed', { sessionId, userId, code: err.code });
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: statusForChatError(err.code) },
      );
    }
    logger.error('api_v1.ask_unexpected_error', err, { sessionId, userId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let fullAnswer = '';
      try {
        if (!first.done && first.value) {
          controller.enqueue(encoder.encode(first.value));
          fullAnswer += first.value;
        }
        for await (const chunk of generator) {
          controller.enqueue(encoder.encode(chunk));
          fullAnswer += chunk;
        }
        // Fire-and-forget — see UsageEventRepository's doc comment for
        // why this is an estimate, not Gemini's own reported token
        // count.
        const visibleAnswer = fullAnswer.split('\u0000')[0] ?? fullAnswer;
        void usageEventRepository
          .logGeminiChat(estimateTokens(question, visibleAnswer))
          .catch((err) => logger.warn('usage.log_failed', { error: String(err) }));
      } catch (err) {
        logger.error('api_v1.ask_stream_interrupted', err, { sessionId, userId });
        controller.enqueue(
          encoder.encode('\n\n[The response was interrupted. Please try asking again.]'),
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' },
  });
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function statusForChatError(code: ChatErrorCode): number {
  switch (code) {
    case 'SESSION_NOT_FOUND':
      return 404;
    case 'INVALID_INPUT':
      return 400;
    case 'AI_ERROR':
    default:
      return 502;
  }
}
