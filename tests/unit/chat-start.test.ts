import { afterEach, expect, it, vi } from 'vitest';
import { finishStart, pendingChat, startChat, takePreparedChat } from '@/lib/chat-start';

const url = 'https://example.com/';
const chat = { sessionId: 'id', site: { url, title: 'Example' } };
function respond(body: string) {
  const bytes = new TextEncoder().encode(body);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              for (const byte of bytes) c.enqueue(Uint8Array.of(byte));
              c.close();
            },
          }),
          { headers: { 'content-type': 'application/x-ndjson' } },
        ),
    ),
  );
}
afterEach(() => {
  const job = pendingChat();
  if (job) finishStart(job);
  vi.unstubAllGlobals();
});
it('keeps progress across stages, decodes fragmented suggestions and hands over the session once', async () => {
  respond(
    [
      { stage: 'indexing', cached: true, words: 99 },
      { stage: 'opening' },
      { chat },
      { questions: ['🌐?'] },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n'),
  );
  const job = startChat(url);
  expect(pendingChat()).toBe(job);
  expect(job.snapshot().stage).toBe('reading');
  const notify = vi.fn();
  const off = job.subscribe(notify);
  const result = await job.result;
  off();
  expect(notify).toHaveBeenCalledTimes(2);
  expect(job.snapshot()).toEqual({ stage: 'opening', cached: true, words: 99 });
  if (!('chat' in result)) throw Error(result.error);
  finishStart(job, result.chat);
  expect(pendingChat()).toBeUndefined();
  const prepared = takePreparedChat('id');
  expect(prepared?.site).toEqual(chat.site);
  expect(await prepared?.pendingQuestions).toEqual(['🌐?']);
  expect(takePreparedChat('id')).toBeUndefined();
});
it('clears the previous job without letting an old result replace a newer one', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(chat)),
  );
  const first = startChat(url);
  const current = startChat(url);
  expect(first.controller.signal.aborted).toBe(true);
  finishStart(first, chat);
  expect(pendingChat()).toBe(current);
  expect(await current.result).toEqual({ chat });
  finishStart(current, chat);
  expect(takePreparedChat('different')).toBeUndefined();
});
it('handles stream errors and truncated responses without losing a prepared chat', async () => {
  respond('{"error":"Blocked"}\n');
  expect(await startChat(url).result).toEqual({ error: 'Blocked' });
  respond('{"stage":"reading"}\n');
  expect(await startChat(url).result).toHaveProperty('error');
  respond(JSON.stringify({ chat }) + '\n{');
  const value = await startChat(url).result;
  if (!('chat' in value)) throw Error(value.error);
  expect(await value.chat.pendingQuestions).toEqual([]);
});
it('displays HTTP errors from a non-streaming deployment', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ error: 'Slow down' }, { status: 429 })),
  );
  expect(await startChat(url).result).toEqual({ error: 'Slow down' });
});
