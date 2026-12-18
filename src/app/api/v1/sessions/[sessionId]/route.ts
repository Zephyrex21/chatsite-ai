import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { NextResponse } from 'next/server';
import { authenticateApiRequest } from '@/lib/api-keys/authenticate-request';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { GeminiClient } from '@/lib/ai/gemini-client';
import { getGeminiApiKey } from '@/lib/ai/gemini-api-key';
import { apiKeyRateLimit } from '@/lib/rate-limit/client';
import { logger } from '@/lib/logger';

const sessionRepository = new PrismaChatSessionRepository();
const chatService = new ChatService(new GeminiClient(getGeminiApiKey()), sessionRepository);

/** Fetches a session's content and full message history. Ownership-checked exactly like the web app's equivalent route — a session belonging to a different key's owner reports as not found. */
export async function GET(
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
    return NextResponse.json({ error: 'Too many requests. Try again shortly.' }, { status: 429 });
  }

  try {
    const chatSession = await chatService.getSession(sessionId, userId);
    return NextResponse.json({
      sessionId: chatSession.id,
      site: { url: chatSession.site.url, title: chatSession.site.title },
      additionalSources: chatSession.additionalSources.map((s) => ({
        url: s.site.url,
        title: s.site.title,
      })),
      messages: chatSession.messages.map((m) => ({ role: m.role, content: m.content })),
    });
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    logger.error('api_v1.session_get_unexpected_error', err, { sessionId, userId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}

/** Deletes a session — same cascade-delete semantics as the web app's delete-chat feature. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const userId = await authenticateApiRequest(request);
  if (!userId) {
    return NextResponse.json({ error: 'Invalid or missing API key.' }, { status: 401 });
  }

  try {
    await chatService.deleteSession(sessionId, userId);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    if (err instanceof ChatError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
    }
    logger.error('api_v1.session_delete_unexpected_error', err, { sessionId, userId });
    return NextResponse.json({ error: 'An unexpected error occurred.' }, { status: 500 });
  }
}
