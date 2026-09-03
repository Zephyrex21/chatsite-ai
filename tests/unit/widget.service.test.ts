import { describe, it, expect } from 'vitest';
import type { Widget } from '@prisma/client';
import { WidgetService } from '@/lib/services/widget/widget.service';
import type { WidgetAskTurn } from '@/lib/services/widget/widget.service';
import type {
  ChatSessionRepository,
  ChatSessionWithHistory,
} from '@/lib/repositories/chat-session.repository';
import type { WidgetRepository, CreateWidgetInput } from '@/lib/repositories/widget.repository';
import type { AiClient, StreamAnswerParams } from '@/lib/ai/types';
import type { RetrievalService, RetrievedChunk } from '@/lib/rag/retrieval.service';

function makeSession(overrides: Partial<ChatSessionWithHistory> = {}): ChatSessionWithHistory {
  return {
    id: 'session-1',
    userId: 'user-1',
    siteId: 'site-1',
    site: {
      id: 'site-1',
      url: 'https://example.com/docs',
      title: 'Example Docs',
      markdown: '# Docs\n\nContent here.',
      wordCount: 3,
      suggestedQuestions: [],
      scrapedAt: new Date(),
      expiresAt: null,
      contentChangedAt: null,
    },
    isShared: false,
    shareSlug: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    messages: [],
    additionalSources: [],
    ...overrides,
  } as ChatSessionWithHistory;
}

class FakeChatSessionRepository implements ChatSessionRepository {
  private sessions = new Map<string, ChatSessionWithHistory>();

  seed(session: ChatSessionWithHistory) {
    this.sessions.set(session.id, session);
  }
  async create(): Promise<ChatSessionWithHistory> {
    throw new Error('not used by WidgetService tests');
  }
  async findWithHistory(sessionId: string): Promise<ChatSessionWithHistory | null> {
    return this.sessions.get(sessionId) ?? null;
  }
  async findByUser(): Promise<ChatSessionWithHistory[]> {
    return [];
  }
  async addMessage(): Promise<void> {}
  async enableSharing(): Promise<string> {
    return 'unused';
  }
  async findByShareSlug(): Promise<ChatSessionWithHistory | null> {
    return null;
  }
  async addSource(): Promise<void> {}
  async delete(): Promise<void> {}
}

class FakeWidgetRepository implements WidgetRepository {
  private widgets = new Map<string, Widget>();
  private nextId = 1;

  async create(input: CreateWidgetInput): Promise<Widget> {
    const widget: Widget = {
      id: `widget-${this.nextId++}`,
      userId: input.userId,
      sessionId: input.sessionId,
      publicKey: `key-${this.widgets.size + 1}`,
      allowedOrigin: input.allowedOrigin,
      isActive: true,
      createdAt: new Date(),
    };
    this.widgets.set(widget.id, widget);
    return widget;
  }
  async findByPublicKey(publicKey: string): Promise<Widget | null> {
    for (const widget of this.widgets.values()) {
      if (widget.publicKey === publicKey) return widget;
    }
    return null;
  }
  async findBySession(sessionId: string): Promise<Widget | null> {
    for (const widget of this.widgets.values()) {
      if (widget.sessionId === sessionId) return widget;
    }
    return null;
  }
  async findByUser(userId: string): Promise<Widget[]> {
    return Array.from(this.widgets.values()).filter((w) => w.userId === userId);
  }
  async setActive(id: string, isActive: boolean): Promise<Widget> {
    const widget = this.widgets.get(id)!;
    widget.isActive = isActive;
    return widget;
  }
  async delete(id: string): Promise<void> {
    this.widgets.delete(id);
  }
}

class FakeAiClient implements AiClient {
  constructor(private readonly answerChunks: string[] = ['An answer.']) {}
  async *streamAnswer(params: StreamAnswerParams): AsyncGenerator<string> {
    void params; // required for subclasses below to override with a matching signature
    for (const chunk of this.answerChunks) yield chunk;
  }
  async suggestQuestions(): Promise<string[]> {
    return [];
  }
  async embedTexts(): Promise<number[][]> {
    return [];
  }
  async extractStructuredData(): Promise<Record<string, string>[]> {
    return [];
  }
}

class FakeRetrievalService {
  constructor(private readonly chunks: RetrievedChunk[] = []) {}
  async retrieveRelevantChunks(): Promise<RetrievedChunk[]> {
    return this.chunks;
  }
}

function makeService(
  options: {
    sessionRepo?: FakeChatSessionRepository;
    widgetRepo?: FakeWidgetRepository;
    aiClient?: AiClient;
    chunks?: RetrievedChunk[];
  } = {},
) {
  const sessionRepo = options.sessionRepo ?? new FakeChatSessionRepository();
  const widgetRepo = options.widgetRepo ?? new FakeWidgetRepository();
  const aiClient = options.aiClient ?? new FakeAiClient();
  const retrievalService = new FakeRetrievalService(options.chunks ?? []);
  const service = new WidgetService(
    aiClient,
    widgetRepo,
    sessionRepo,
    retrievalService as unknown as RetrievalService,
  );
  return { service, sessionRepo, widgetRepo };
}

async function collect(gen: AsyncGenerator<string>): Promise<string> {
  let out = '';
  for await (const chunk of gen) out += chunk;
  return out;
}

describe('WidgetService.createWidget', () => {
  it('creates a widget for a session the caller owns', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());

    const widget = await service.createWidget('session-1', 'user-1', 'https://example.com');

    expect(widget.sessionId).toBe('session-1');
    expect(widget.userId).toBe('user-1');
    expect(widget.allowedOrigin).toBe('https://example.com');
    expect(widget.isActive).toBe(true);
  });

  it('is idempotent — a second call returns the same widget rather than creating a duplicate', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());

    const first = await service.createWidget('session-1', 'user-1', 'https://example.com');
    const second = await service.createWidget('session-1', 'user-1', 'https://example.com');

    expect(second.id).toBe(first.id);
  });

  it('throws SESSION_NOT_FOUND for a session that does not exist', async () => {
    const { service } = makeService();
    await expect(
      service.createWidget('does-not-exist', 'user-1', 'https://example.com'),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });

  it('throws SESSION_NOT_FOUND (not a permissions error) for a session owned by someone else', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession({ userId: 'user-a' }));

    await expect(
      service.createWidget('session-1', 'user-b', 'https://example.com'),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });

  it('throws SESSION_NOT_FOUND for a guest (ownerless) session — widgets require a signed-in owner', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession({ userId: null }));

    await expect(
      service.createWidget('session-1', 'user-1', 'https://example.com'),
    ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });
  });
});

describe('WidgetService.setWidgetActive / deleteWidget', () => {
  it('toggles isActive on an existing widget', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());
    await service.createWidget('session-1', 'user-1', 'https://example.com');

    const updated = await service.setWidgetActive('session-1', 'user-1', false);
    expect(updated.isActive).toBe(false);
  });

  it('throws WIDGET_NOT_FOUND when toggling a session with no widget yet', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());

    await expect(service.setWidgetActive('session-1', 'user-1', false)).rejects.toMatchObject({
      code: 'WIDGET_NOT_FOUND',
    });
  });

  it('deleteWidget is idempotent — deleting twice does not throw', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());
    await service.createWidget('session-1', 'user-1', 'https://example.com');

    await service.deleteWidget('session-1', 'user-1');
    await expect(service.deleteWidget('session-1', 'user-1')).resolves.toBeUndefined();
  });
});

describe('WidgetService.resolveWidget', () => {
  it('resolves an active widget requested from its allowed origin', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());
    const widget = await service.createWidget('session-1', 'user-1', 'https://example.com');

    const resolved = await service.resolveWidget(widget.publicKey, 'https://example.com');
    expect(resolved.session.id).toBe('session-1');
  });

  it('throws ORIGIN_NOT_ALLOWED for a mismatched origin', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());
    const widget = await service.createWidget('session-1', 'user-1', 'https://example.com');

    await expect(
      service.resolveWidget(widget.publicKey, 'https://a-different-site.com'),
    ).rejects.toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
  });

  it('throws ORIGIN_NOT_ALLOWED when no Origin header is present at all', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());
    const widget = await service.createWidget('session-1', 'user-1', 'https://example.com');

    await expect(service.resolveWidget(widget.publicKey, null)).rejects.toMatchObject({
      code: 'ORIGIN_NOT_ALLOWED',
    });
  });

  it('throws WIDGET_NOT_FOUND for an unknown public key', async () => {
    const { service } = makeService();
    await expect(
      service.resolveWidget('not-a-real-key', 'https://example.com'),
    ).rejects.toMatchObject({ code: 'WIDGET_NOT_FOUND' });
  });

  it('throws WIDGET_NOT_FOUND for a disabled widget, even from the correct origin', async () => {
    const { service, sessionRepo } = makeService();
    sessionRepo.seed(makeSession());
    const widget = await service.createWidget('session-1', 'user-1', 'https://example.com');
    await service.setWidgetActive('session-1', 'user-1', false);

    await expect(
      service.resolveWidget(widget.publicKey, 'https://example.com'),
    ).rejects.toMatchObject({ code: 'WIDGET_NOT_FOUND' });
  });
});

describe('WidgetService.ask', () => {
  it('streams an answer without persisting anything (no addMessage call)', async () => {
    const sessionRepo = new FakeChatSessionRepository();
    let addMessageCalls = 0;
    sessionRepo.addMessage = async () => {
      addMessageCalls++;
    };
    sessionRepo.seed(makeSession());
    const { service } = makeService({ sessionRepo });
    const session = makeSession();

    const answer = await collect(service.ask(session, 'What is this page about?', []));

    expect(answer).toBe('An answer.');
    expect(addMessageCalls).toBe(0);
  });

  it('rejects a question over the length limit before calling the AI client at all', async () => {
    let streamCalls = 0;
    class CountingAiClient extends FakeAiClient {
      async *streamAnswer(params: StreamAnswerParams): AsyncGenerator<string> {
        streamCalls++;
        yield* super.streamAnswer(params);
      }
    }
    const { service } = makeService({ aiClient: new CountingAiClient() });
    const session = makeSession();

    await expect(collect(service.ask(session, 'x'.repeat(2001), []))).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(streamCalls).toBe(0);
  });

  it('caps caller-supplied history to the last 12 turns', async () => {
    let receivedHistoryLength = 0;
    class CapturingAiClient extends FakeAiClient {
      async *streamAnswer(params: StreamAnswerParams): AsyncGenerator<string> {
        receivedHistoryLength = params.history.length;
        yield* super.streamAnswer(params);
      }
    }
    const { service } = makeService({ aiClient: new CapturingAiClient() });
    const session = makeSession();
    const longHistory: WidgetAskTurn[] = Array.from({ length: 30 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `turn ${i}`,
    }));

    await collect(service.ask(session, 'a question', longHistory));

    expect(receivedHistoryLength).toBe(12);
  });

  it('appends a citation payload when retrieval finds grounding chunks', async () => {
    const { service } = makeService({
      aiClient: new FakeAiClient(['The answer is [1].']),
      chunks: [{ siteId: 'site-1', content: 'Grounding content.', chunkIndex: 0, similarity: 0.9 }],
    });
    const session = makeSession();

    const answer = await collect(service.ask(session, 'a question', []));

    expect(answer).toContain('\u0000');
    expect(answer).toContain('"sources"');
  });
});
