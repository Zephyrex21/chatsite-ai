import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiClient } from '@/lib/ai/gemini-client';

const generate = vi.hoisted(() => vi.fn());
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContentStream: generate };
  },
}));

function answer() {
  return new GeminiClient('test-only').streamAnswer({
    history: [],
    question: 'What is this?',
    systemInstruction: 'Use the page.',
  });
}
async function* success() {
  yield { text: 'From the page' };
}
afterEach(() => {
  vi.useRealTimers();
  generate.mockReset();
});

describe('Chat startup and streaming', () => {
  it('aborts a stalled first token and starts the backup model', async () => {
    vi.useFakeTimers();
    generate
      .mockImplementationOnce(async function* ({ config }) {
        yield { text: '' };
        await new Promise((_, reject) =>
          config.abortSignal.addEventListener('abort', () => reject(new Error('timeout'))),
        );
      })
      .mockImplementationOnce(success);
    const stream = answer();
    const pending = stream.next();
    await vi.advanceTimersByTimeAsync(15000);
    await expect(pending).resolves.toMatchObject({ value: 'From the page' });
    expect(generate.mock.calls[0]?.[0].model).not.toBe(generate.mock.calls[1]?.[0].model);
    await stream.next();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recovers if the first model returns no text', async () => {
    generate.mockResolvedValueOnce([]).mockImplementationOnce(success);
    const stream = answer();
    await expect(stream.next()).resolves.toMatchObject({ value: 'From the page' });
    await stream.next();
  });

  it('never duplicates a visible answer on an interrupted stream', async () => {
    generate.mockImplementationOnce(async function* () {
      yield { text: 'Partial' };
      throw new Error('Disconnected');
    });
    const stream = answer();
    await expect(stream.next()).resolves.toMatchObject({ value: 'Partial' });
    await expect(stream.next()).rejects.toThrow('interrupted');
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
