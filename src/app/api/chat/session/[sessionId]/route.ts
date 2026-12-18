import { clearPreferences } from '@/lib/repositories/history-preferences';
import { starterQuestions } from '@/lib/starter-questions';
import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { apiRateLimit } from '@/lib/rate-limit/client';
import { resolveRateLimitIdentifier } from '@/lib/rate-limit/identifier';
import { logger } from '@/lib/logger';

const chatService = new ChatService(
  new GeminiClient(getGeminiApiKey()),
  new PrismaChatSessionRepository(),
);

export async function GET(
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
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('rate_limit.hit', { route: '/api/chat/session/[sessionId]', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  try {
    const chatSession = await chatService.getSession(sessionId, userId);

    // The moment after which a content change is "news" to this
    // conversation — before the first message, that's the session's
    // own creation time (nothing to compare against otherwise).
    const lastActivityAt =
      chatSession.messages.length > 0
        ? chatSession.messages[chatSession.messages.length - 1]!.createdAt
        : chatSession.createdAt;

    const allLinkedSites = [chatSession.site, ...chatSession.additionalSources.map((s) => s.site)];
    const reader = new URL(request.url).searchParams.get('reader');
    if (reader !== null) {
      const page = allLinkedSites.find((s) => s.url === reader);
      return NextResponse.json(page ? { text: page.markdown } : { error: 'Page unavailable.' }, {
        status: page ? 200 : 404,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const changedSinceLastMessage = allLinkedSites
      .filter((site) => site.contentChangedAt && site.contentChangedAt > lastActivityAt)
      .map((site) => ({ url: site.url, title: site.title }));

    return NextResponse.json({
      sessionId: chatSession.id,
      isShared: chatSession.isShared,
      site: { url: chatSession.site.url, title: chatSession.site.title },
      messages: chatSession.messages.map((m) => ({
        role: m.role,
        content: m.content,
        sources: m.sources ?? undefined,
      })),
      suggestedQuestions: chatSession.site.suggestedQuestions.length
        ? chatSession.site.suggestedQuestions
        : starterQuestions(chatSession.site.markdown, chatSession.site.title),
      additionalSources: chatSession.additionalSources.map((s) => ({
        url: s.site.url,
        title: s.site.title,
      })),
      changedSinceLastMessage,
    });
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    logger.error('chat_session.get_unexpected_error', err, { sessionId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}

/**
 * Deletes a chat session entirely. Its messages, additional/crawled
 * sources, and any crawl jobs all cascade via the database's own ON
 * DELETE CASCADE constraints (see ChatService.deleteSession's doc
 * comment) — this route is just the ownership check plus a single
 * delete call, nothing more. The scraped page itself is left alone,
 * since it's a shared cache another session may still depend on.
 */
export async function DELETE(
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
  const { success, unavailable } = await checkBudget(apiRateLimit, identifier);
  if (unavailable) return budgetUnavailable();
  if (!success) {
    logger.warn('rate_limit.hit', { route: 'DELETE /api/chat/session/[sessionId]', identifier });
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  try {
    await chatService.deleteSession(sessionId, userId);
    if (userId)
      await clearPreferences(userId, sessionId).catch(() => logger.warn('history.cleanup_failed'));
    logger.info('chat_session.deleted', { sessionId });
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    logger.error('chat_session.delete_unexpected_error', err, { sessionId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
