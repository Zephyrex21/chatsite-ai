import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import {
  WidgetService,
  WidgetError,
  type WidgetAskTurn,
} from '@/lib/services/widget/widget.service';
import { PrismaWidgetRepository } from '@/lib/repositories/widget.repository';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { widgetRateLimit } from '@/lib/rate-limit/client';
import { logger } from '@/lib/logger';

const widgetRepository = new PrismaWidgetRepository();
const sessionRepository = new PrismaChatSessionRepository();
const chunkRepository = new PrismaSiteChunkRepository();
const geminiClient = new GeminiClient(getGeminiApiKey());
const retrievalService = new RetrievalService(geminiClient, chunkRepository);
const widgetService = new WidgetService(
  geminiClient,
  widgetRepository,
  sessionRepository,
  retrievalService,
);

const MAX_HISTORY_ARRAY_LENGTH = 20; // pre-slice sanity cap — WidgetService.ask trims further

function corsHeaders(origin: string | null): HeadersInit {
  // Reflects the specific requesting origin rather than "*" — this
  // endpoint's actual access control is resolveWidget()'s allowedOrigin
  // check below, not these headers (CORS is a browser-enforced
  // convenience, not a security boundary on its own: a non-browser
  // client can send any Origin header it wants). Reflecting the origin
  // is what lets a legitimate embed's browser actually read the
  // response, while resolveWidget() is what actually decides whether
  // this origin is allowed to use this widget at all.
  return {
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

/** CORS preflight — browsers send this before the actual POST for any cross-origin request with a JSON body. */
export async function OPTIONS(request: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(request.headers.get('origin')),
  });
}

/**
 * The one fully public, unauthenticated, cross-origin endpoint in this
 * app — see WidgetService's doc comment for the containment strategy
 * that makes exposing this safe: no scraping, no persistence, tight
 * rate limiting, and an origin check before any paid work happens.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ publicKey: string }> },
) {
  const { publicKey } = await params;
  const origin = request.headers.get('origin');
  const headers = corsHeaders(origin);

  // Rate-limited by publicKey+IP BEFORE the origin/widget lookup —
  // otherwise a scripted request storm against one widget could still
  // force a database read per request even after being correctly
  // rejected for a bad origin.
  const ip = request.headers.get('x-forwarded-for') ?? 'unknown';
  const { success, unavailable } = await checkBudget(widgetRateLimit, `${publicKey}:${ip}`);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    return NextResponse.json(
      { error: 'Too many requests. Try again shortly.' },
      { status: 429, headers },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Request body must be valid JSON.' },
      { status: 400, headers },
    );
  }

  const question = extractString(body, 'question');
  if (!question) {
    return NextResponse.json(
      { error: 'A "question" string field is required.' },
      { status: 400, headers },
    );
  }
  const history = extractHistory(body);

  try {
    const { session } = await widgetService.resolveWidget(publicKey, origin);

    const stream = new ReadableStream({
      async start(controller) {
        const encoder = new TextEncoder();
        try {
          for await (const chunk of widgetService.ask(session, question, history)) {
            controller.enqueue(encoder.encode(chunk));
          }
        } catch (err) {
          const message =
            err instanceof WidgetError ? err.message : 'The AI response failed unexpectedly.';
          logger.error('widget.ask_stream_error', err, { publicKey });
          controller.enqueue(encoder.encode(`\n\n[Error: ${message}]`));
        } finally {
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
    });
  } catch (err) {
    if (err instanceof WidgetError) {
      const status =
        err.code === 'WIDGET_NOT_FOUND' ? 404 : err.code === 'ORIGIN_NOT_ALLOWED' ? 403 : 400;
      return NextResponse.json({ error: err.message, code: err.code }, { status, headers });
    }
    logger.error('widget.ask_unexpected_error', err, { publicKey });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500, headers });
  }
}

function extractString(body: unknown, key: string): string | null {
  if (typeof body !== 'object' || body === null || !(key in body)) return null;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function extractHistory(body: unknown): WidgetAskTurn[] {
  if (typeof body !== 'object' || body === null || !('history' in body)) return [];
  const value = (body as Record<string, unknown>).history;
  if (!Array.isArray(value)) return [];

  const turns: WidgetAskTurn[] = [];
  for (const item of value.slice(0, MAX_HISTORY_ARRAY_LENGTH)) {
    if (typeof item !== 'object' || item === null) continue;
    const role = (item as Record<string, unknown>).role;
    const content = (item as Record<string, unknown>).content;
    if ((role === 'user' || role === 'assistant') && typeof content === 'string') {
      turns.push({ role, content });
    }
  }
  return turns;
}
