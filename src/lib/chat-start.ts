import { withUserGeminiKeyHeader } from './user-gemini-key';
import { withUserFirecrawlKeyHeader } from './user-firecrawl-key';

interface CreatedChat {
  sessionId: string;
  site?: { url: string; title: string | null };
  suggestedQuestions?: string[];
}

type Result = { chat: CreatedChat } | { error: string };

async function createChat(url: string, signal: AbortSignal): Promise<Result> {
  try {
    const response = await fetch('/api/chat/session', {
      method: 'POST',
      headers: withUserFirecrawlKeyHeader(
        withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
      ),
      body: JSON.stringify({ url }),
      signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.sessionId || typeof data.sessionId !== 'string') {
      return {
        error:
          typeof data?.error === 'string'
            ? data.error
            : 'Could not read this page. Check the link and try again.',
      };
    }
    return { chat: data };
  } catch {
    return { error: 'Could not reach the server. Check your connection and try again.' };
  }
}

// Only set from browser click handlers. The URL and credentials stay out of
// navigation history, and mounting the loading view twice never repeats a POST.
let pending: { url: string; controller: AbortController; result: Promise<Result> } | undefined;
let prepared: CreatedChat | undefined;

export function startChat(url: string) {
  pending?.controller.abort();
  prepared = undefined;
  const controller = new AbortController();
  pending = { url, controller, result: createChat(url, controller.signal) };
  return pending;
}

export function pendingChat() {
  return pending;
}

export function finishStart(job: NonNullable<typeof pending>, chat?: CreatedChat) {
  if (job !== pending) return;
  if (!chat) job.controller.abort();
  pending = undefined;
  prepared = chat;
}

// A just-created chat has no prior messages or extra sources. Skip a second
// round trip once. Reloads, shared links and older API responses use the GET.
export function takePreparedChat(id: string) {
  const chat = prepared;
  prepared = undefined;
  if (chat?.sessionId !== id || !chat.site) return;
  return {
    sessionId: id,
    site: chat.site,
    suggestedQuestions: chat.suggestedQuestions ?? [],
    messages: [],
    additionalSources: [],
    changedSinceLastMessage: [],
  };
}
