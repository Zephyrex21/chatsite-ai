import { withUserGeminiKeyHeader } from './user-gemini-key';
import { withUserFirecrawlKeyHeader } from './user-firecrawl-key';

interface CreatedChat {
  sessionId: string;
  site?: { url: string; title: string | null };
  suggestedQuestions?: string[];
  pendingQuestions?: Promise<string[]>;
}

type Result = { chat: CreatedChat } | { error: string };

export type Progress = {
  stage: 'reading' | 'indexing' | 'opening';
  cached?: boolean;
  words?: number;
};
async function* sessionEvents(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let partial = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const lines = (partial + decoder.decode(value, { stream: true })).split('\n');
      partial = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) yield JSON.parse(line);
    }
    partial += decoder.decode();
    if (partial.trim()) yield JSON.parse(partial);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function createChat(
  url: string,
  signal: AbortSignal,
  progress: (status: Progress) => void,
): Promise<Result> {
  try {
    const response = await fetch('/api/chat/session', {
      method: 'POST',
      headers: withUserFirecrawlKeyHeader(
        withUserGeminiKeyHeader({
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
        }),
      ),
      body: JSON.stringify({ url }),
      signal,
    });
    if (
      response.ok &&
      response.body &&
      response.headers.get('content-type')?.includes('application/x-ndjson')
    ) {
      const events = sessionEvents(response.body);
      while (true) {
        const { value, done } = await events.next();
        if (done) throw new Error('Session stream ended early');
        if (value.error) {
          await events.return(undefined);
          return { error: value.error };
        }
        if (value.stage) progress(value);
        if (value.chat?.sessionId) {
          const pendingQuestions = events
            .next()
            .then((event) => event.value?.questions ?? [])
            .catch(() => [])
            .finally(() => events.return(undefined));
          return { chat: { ...value.chat, pendingQuestions } };
        }
      }
    }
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
let pending:
  | {
      subscribe: (notify: () => void) => () => void;
      snapshot: () => Progress;
      url: string;
      controller: AbortController;
      result: Promise<Result>;
    }
  | undefined;
let prepared: CreatedChat | undefined;

export function startChat(url: string) {
  pending?.controller.abort();
  prepared = undefined;
  const controller = new AbortController();
  const listeners = new Set<() => void>();
  let current: Progress = { stage: 'reading' };
  pending = {
    url,
    controller,
    subscribe(notify) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    snapshot: () => current,
    result: createChat(url, controller.signal, (status) => {
      current = { ...current, ...status };
      listeners.forEach((notify) => notify());
    }),
  };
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
    pendingQuestions: chat.pendingQuestions,
    messages: [],
    additionalSources: [],
    changedSinceLastMessage: [],
  };
}
