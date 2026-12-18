import { describe, expect, it, vi } from 'vitest';
import { encodeEvent, readAnswer } from '@/lib/answer-stream';

const start = encodeEvent({ type: 'start' });
const text = encodeEvent({ type: 'delta', text: 'A 🌎\nनमस्ते [1]' });
const done = encodeEvent({ type: 'done' });
const sources = [
  {
    index: 1,
    siteUrl: 'https://example.com/',
    siteTitle: 'Example',
    snippet: 'Example',
    similarity: 1,
    chunkIndex: 0,
  },
];

function response(value: string, eventStream = true) {
  const bytes = new TextEncoder().encode(value);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }),
    { headers: { 'Content-Type': eventStream ? 'text/event-stream' : 'text/plain' } },
  );
}

describe('answer stream', () => {
  it('decodes even byte-sized frames and never displays metadata', async () => {
    const paint = vi.fn();
    const result = await readAnswer(
      response(start + text + encodeEvent({ type: 'sources', sources }) + done),
      paint,
    );
    expect(result).toEqual({ content: 'A 🌎\nनमस्ते [1]', sources });
    expect(paint.mock.calls).toEqual([[result.content]]);
  });
  it('delivers text before the stream ends', async () => {
    let send!: (data: string) => void;
    let close!: () => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        send = (data) => controller.enqueue(new TextEncoder().encode(data));
        close = () => controller.close();
      },
    });
    const paint = vi.fn();
    const answer = readAnswer(
      new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }),
      paint,
    );
    send(start + text);
    await vi.waitFor(() => expect(paint).toHaveBeenCalledWith('A 🌎\nनमस्ते [1]'));
    send(encodeEvent({ type: 'delta', text: ' More.' }) + done);
    close();
    expect((await answer).content).toBe('A 🌎\nनमस्ते [1] More.');
  });
  it('detects premature EOF after partial content', async () => {
    await expect(readAnswer(response(start + text), vi.fn())).rejects.toThrow('interrupted');
  });
  it('reports errors in the stream separately from the answer', async () => {
    const paint = vi.fn();
    await expect(
      readAnswer(response(start + encodeEvent({ type: 'error', message: 'Try later' })), paint),
    ).rejects.toThrow('Try later');
    expect(paint).not.toHaveBeenCalled();
  });
  it('preserves HTTP error details', async () => {
    await expect(
      readAnswer(Response.json({ error: 'Limit reached' }, { status: 429 }), vi.fn()),
    ).rejects.toThrow('Limit reached');
  });
  it('can still consume the previous wire format', async () => {
    const result = await readAnswer(
      response('Answer [1]\u0000' + JSON.stringify({ sources }), false),
      vi.fn(),
    );
    expect(result).toEqual({ content: 'Answer [1]', sources });
  });
});
