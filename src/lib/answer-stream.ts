import type { CitationSource } from '@/components/chat/CitationBadge';

export interface Answer {
  content: string;
  sources?: CitationSource[];
}

export type ChatEvent =
  | { type: 'start' }
  | { type: 'delta'; text: string }
  | { type: 'sources'; sources: CitationSource[] }
  | { type: 'error'; message: string }
  | { type: 'done' };

export function encodeEvent(event: ChatEvent) {
  return 'data: ' + JSON.stringify(event) + '\n\n';
}

export class AnswerError extends Error {}

/** One JSON data line per SSE event. Fetch chunks can split anywhere, even
 * in the middle of a UTF-8 character, or combine many events into one. */
export async function readAnswer(
  response: Response,
  onText: (text: string) => void,
): Promise<Answer> {
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => null);
    throw new AnswerError(data?.error || 'The AI did not respond. Please try again.');
  }
  const events = response.headers.get('Content-Type')?.includes('text/event-stream');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let sources: CitationSource[] | undefined;
  let ended = false;

  function append(text: string) {
    if (!text) return;
    content += text;
    onText(content);
  }

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      if (events) {
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end).trimEnd();
          buffer = buffer.slice(end + 1);
          if (!line.startsWith('data:')) continue;
          const event: ChatEvent = JSON.parse(line.slice(5));
          if (event.type === 'error') throw new AnswerError(event.message);
          if (event.type === 'delta') append(event.text);
          if (event.type === 'sources') sources = event.sources;
          if (event.type === 'done') ended = true;
        }
      } else {
        // Accept the original plain-text protocol during rolling deployments.
        const boundary = buffer.indexOf('\u0000');
        append(boundary < 0 ? buffer : buffer.slice(0, boundary));
        buffer = boundary < 0 ? '' : buffer.slice(boundary);
        if (done && buffer) sources = JSON.parse(buffer.slice(1)).sources;
      }
      if (done) break;
    }
    if (events && !ended) throw new AnswerError('The answer was interrupted. Please try again.');
    if (!content.trim()) throw new AnswerError('No answer was received. Please try again.');
    return { content, sources };
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Paint the first words immediately. Coalesced chunks catch up at an
 * adaptive rate without ever blocking the network reader. */
export function createAnswerDisplay(paint: (text: string) => void, signal: AbortSignal) {
  let received = '';
  let shown = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolve: (() => void) | undefined;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function advance() {
    timer = undefined;
    if (signal.aborted) return;
    const remaining = received.length - shown;
    let end =
      reduced || document.hidden
        ? received.length
        : Math.min(received.length, shown + Math.max(5, Math.ceil(remaining / 10)));
    // Keep UTF-16 surrogate pairs together.
    if (end < received.length && /[\uD800-\uDBFF]/.test(received.charAt(end - 1))) end++;
    shown = end;
    paint(received.slice(0, shown));
    if (shown < received.length) timer = setTimeout(advance, 30);
    else resolve?.();
  }
  function cancel() {
    clearTimeout(timer);
    resolve?.();
  }
  signal.addEventListener('abort', cancel, { once: true });
  return {
    push(text: string) {
      received = text;
      if (!timer) advance();
    },
    async drain() {
      if (timer && !signal.aborted)
        await new Promise<void>((done) => {
          resolve = done;
        });
    },
    dispose() {
      signal.removeEventListener('abort', cancel);
      cancel();
    },
  };
}
