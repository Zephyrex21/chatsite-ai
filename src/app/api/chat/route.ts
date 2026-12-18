import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { encodeEvent } from '@/lib/answer-stream';
import { auth } from '@/auth';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError, type ChatErrorCode } from '@/lib/services/chat/types';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { resolveRequestAiClient } from '@/lib/ai/resolve-request-ai-client';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { UsageEventRepository } from '@/lib/repositories/usage-event.repository';
import { estimateTokens } from '@/lib/usage/estimate-tokens';
import { expensiveRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const sessionRepository = new PrismaChatSessionRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const defaultAiClient = new GeminiClient(getGeminiApiKey());
const usageEventRepository = new UsageEventRepository();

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
    logger.warn('rate_limit.hit', { route: '/api/chat', identifier });
    return jsonError('Too many requests. Try again shortly.', 429);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError('Request body must be valid JSON.', 400);
  }

  const sessionId = extractString(body, 'sessionId');
  const question = extractString(body, 'question');
  if (!sessionId || !question) {
    return jsonError('Both "sessionId" and "question" string fields are required.', 400);
  }

  logger.info('chat.requested', { sessionId, questionLength: question.length });

  // Bring-your-own-key: a per-request ChatService wrapping a fresh
  // GeminiClient when the caller supplied their own key via header,
  // otherwise the shared server-key client. Rate limiting above still
  // applies regardless — it protects this app's own infrastructure
  // (DB writes, function invocations), which matters independent of
  // whose Gemini key answers the question.
  const aiClient = resolveRequestAiClient(request, defaultAiClient);
  const chatService = new ChatService(
    aiClient,
    sessionRepository,
    new RetrievalService(aiClient, chunkRepository),
  );

  const abort = new AbortController();
  const signal = AbortSignal.any([request.signal, abort.signal]);
  const generator = chatService.ask(
    sessionId,
    question,
    userId,
    signal,
    typeof body === 'object' && body !== null && 'retry' in body && body.retry === true,
  );
  const events = request.headers.get('Accept')?.includes('text/event-stream');
  const encoder = new TextEncoder();
  let visibleAnswer = '';
  let started = false;
  let cancelled = false;

  // Preserve early HTTP errors for older clients. The web app opts into
  // SSE and receives a start event before retrieval or model generation.
  if (!events) {
    try {
      const first = await generator.next();
      if (!first.done) visibleAnswer = first.value;
    } catch (err) {
      if (err instanceof ChatError) {
        if (err.code === 'AI_ERROR')
          logger.error('chat.ai_failed', err.cause ?? err, { sessionId });
        return jsonError(err.message, statusForChatError(err.code), err.code);
      }
      logger.error('chat.unexpected_error', err, { sessionId });
      return jsonError('An unexpected error occurred.', 500);
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (events) controller.enqueue(encoder.encode(encodeEvent({ type: 'start' })));
      else if (visibleAnswer) controller.enqueue(encoder.encode(visibleAnswer));
    },
    async pull(controller) {
      try {
        const { done, value } = await generator.next();
        if (cancelled) return;
        if (done) {
          if (events) controller.enqueue(encoder.encode(encodeEvent({ type: 'done' })));
          controller.close();
          logger.info('chat.completed', { sessionId });
          void usageEventRepository
            .logGeminiChat(estimateTokens(visibleAnswer))
            .catch((err) => logger.warn('usage.log_failed', { error: String(err) }));
          return;
        }
        const metadata = value.startsWith('\u0000');
        if (!metadata) {
          if (!started) logger.info('chat.first_text', { sessionId });
          started = true;
          visibleAnswer += value;
        }
        const payload = !events
          ? value
          : metadata
            ? encodeEvent({ type: 'sources', sources: JSON.parse(value.slice(1)).sources })
            : encodeEvent({ type: 'delta', text: value });
        controller.enqueue(encoder.encode(payload));
      } catch (err) {
        if (cancelled) return;
        logger.error('chat.stream_interrupted', err, { sessionId });
        const message =
          !started && err instanceof ChatError
            ? err.message
            : 'The response was interrupted. Please try asking again.';
        controller.enqueue(
          encoder.encode(
            events ? encodeEvent({ type: 'error', message }) : '\n\n[' + message + ']',
          ),
        );
        controller.close();
      }
    },
    async cancel() {
      cancelled = true;
      abort.abort();
      await generator.return(undefined);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': events ? 'text/event-stream; charset=utf-8' : 'text/plain; charset=utf-8',
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
      Vary: 'Accept',
    },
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

function jsonError(message: string, status: number, code?: string): Response {
  return new Response(JSON.stringify({ error: message, ...(code ? { code } : {}) }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
