import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { WidgetService, WidgetError } from '@/lib/services/widget/widget.service';
import { PrismaWidgetRepository } from '@/lib/repositories/widget.repository';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { apiRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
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

/**
 * Manages the (at most one) embeddable widget for a session — signed-in
 * only, since creating a public, potentially-abused embed needs a
 * durable owner who can come back and disable it. This is entirely
 * separate from the actual public widget traffic, which never touches
 * auth() at all — see /api/widget/[publicKey]/ask.
 */
async function requireUserId(): Promise<{ userId: string } | { error: NextResponse }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return {
      error: NextResponse.json(
        { error: 'Sign in to create an embeddable widget.' },
        { status: 401 },
      ),
    };
  }
  return { userId };
}

function errorResponse(err: unknown, sessionId: string): NextResponse {
  if (err instanceof WidgetError) {
    const status = err.code === 'SESSION_NOT_FOUND' || err.code === 'WIDGET_NOT_FOUND' ? 404 : 400;
    return NextResponse.json({ error: err.message, code: err.code }, { status });
  }
  logger.error('widget.unexpected_error', err, { sessionId });
  return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
}

/** Returns the current widget config for this session, or null if none exists yet. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const authResult = await requireUserId();
  if ('error' in authResult) return authResult.error;

  const identifier = resolveRateLimitIdentifier({
    userId: authResult.userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  try {
    const widget = await widgetService.getWidgetForSession(sessionId, authResult.userId);
    return NextResponse.json({ widget: widget ? serializeWidget(widget, request) : null });
  } catch (err) {
    return errorResponse(err, sessionId);
  }
}

/** Creates a widget for this session (idempotent — returns the existing one if already created). */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const authResult = await requireUserId();
  if ('error' in authResult) return authResult.error;

  const identifier = resolveRateLimitIdentifier({
    userId: authResult.userId,
    ip: request.headers.get('x-forwarded-for'),
  });
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  try {
    const chatSession = await sessionRepository.findWithHistory(sessionId);
    if (!chatSession || chatSession.userId !== authResult.userId) {
      return NextResponse.json(
        { error: `No chat session found for id "${sessionId}".` },
        { status: 404 },
      );
    }
    // The allowed origin is derived from the page's own URL, not
    // supplied by the caller — a widget for a session about
    // example.com/docs can only ever be embedded on example.com. There's
    // no UI path to widen this in v1; that's a deliberate scope limit,
    // not an oversight (see the Widget model's doc comment).
    const allowedOrigin = new URL(chatSession.site.url).origin;

    const widget = await widgetService.createWidget(sessionId, authResult.userId, allowedOrigin);
    logger.info('widget.created', { sessionId, widgetId: widget.id });
    return NextResponse.json({ widget: serializeWidget(widget, request) });
  } catch (err) {
    return errorResponse(err, sessionId);
  }
}

/** Toggles a widget's enabled/disabled state. Body: { isActive: boolean } */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const authResult = await requireUserId();
  if ('error' in authResult) return authResult.error;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 });
  }
  const isActive =
    typeof body === 'object' && body !== null && 'isActive' in body
      ? Boolean((body as Record<string, unknown>).isActive)
      : null;
  if (isActive === null) {
    return NextResponse.json(
      { error: 'An "isActive" boolean field is required.' },
      { status: 400 },
    );
  }

  try {
    const widget = await widgetService.setWidgetActive(sessionId, authResult.userId, isActive);
    return NextResponse.json({ widget: serializeWidget(widget, request) });
  } catch (err) {
    return errorResponse(err, sessionId);
  }
}

/** Deletes the widget for this session entirely. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const authResult = await requireUserId();
  if ('error' in authResult) return authResult.error;

  try {
    await widgetService.deleteWidget(sessionId, authResult.userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return errorResponse(err, sessionId);
  }
}

function serializeWidget(
  widget: { publicKey: string; allowedOrigin: string; isActive: boolean },
  request: Request,
) {
  const origin = new URL(request.url).origin;
  return {
    publicKey: widget.publicKey,
    allowedOrigin: widget.allowedOrigin,
    isActive: widget.isActive,
    embedSnippet: `<script src="${origin}/widget.js" data-widget="${widget.publicKey}" async></script>`,
  };
}
