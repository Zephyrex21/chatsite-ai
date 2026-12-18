// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { POST } from '@/app/api/chat/route';
import { readAnswer } from '@/lib/answer-stream';

const { generate, save } = vi.hoisted(() => ({ generate: vi.fn(), save: vi.fn() }));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/rate-limit/client', () => ({
  expensiveRateLimit: { limit: async () => ({ success: true }) },
}));
vi.mock('@/lib/repositories/chat-session.repository', () => ({
  PrismaChatSessionRepository: class {
    addMessage = save;
    async findWithHistory(id: string) {
      return {
        id,
        siteId: 'one',
        site: { id: 'one', url: 'https://example.com/', title: 'Example', markdown: 'Test page' },
        messages: [],
        additionalSources: [],
        userId: null,
      };
    }
  },
}));
vi.mock('@/lib/repositories/site-chunk.repository', () => ({
  PrismaSiteChunkRepository: class {
    async findBySiteIds() {
      return [];
    }
  },
}));
vi.mock('@/lib/repositories/usage-event.repository', () => ({
  UsageEventRepository: class {
    logGeminiChat = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('@/lib/ai/gemini-client', () => ({
  GeminiClient: class {
    streamAnswer = generate;
  },
}));

function question(accept = 'text/event-stream') {
  return new Request('https://example.com/api/chat', {
    method: 'POST',
    headers: { Accept: accept, 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 'one', question: 'Describe the site.' }),
  });
}

describe('chat API through the browser decoder', () => {
  it('delivers text before generation ends and saves the full answer exactly once', async () => {
    save.mockClear();
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    generate.mockImplementationOnce(async function* () {
      yield 'Partial';
      await barrier;
      yield ' reply.';
    });
    const response = await POST(question());
    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    expect(response.headers.get('Cache-Control')).toContain('no-transform');
    const paint = vi.fn();
    const answer = readAnswer(response, paint);
    await vi.waitFor(() => expect(paint).toHaveBeenCalledWith('Partial'));
    expect(save).toHaveBeenCalledTimes(1);
    release();
    expect((await answer).content).toBe('Partial reply.');
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith('one', 'assistant', 'Partial reply.', undefined);
  });

  it('keeps the old response type for callers that did not opt in', async () => {
    generate.mockImplementationOnce(async function* () {
      yield 'Short';
      yield ' answer.';
    });
    const response = await POST(question('text/plain'));
    expect(response.headers.get('Content-Type')).toContain('text/plain');
    expect(await response.text()).toBe('Short answer.');
  });
});
