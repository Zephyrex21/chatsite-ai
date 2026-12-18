import { describe, it, expect } from 'vitest';
import { ChatService } from '@/lib/services/chat/chat.service';
import { ChatError } from '@/lib/services/chat/types';
import { AiError, type AiClient, type StreamAnswerParams } from '@/lib/ai/types';
import type {
  ChatSessionRepository,
  ChatSessionWithHistory,
} from '@/lib/repositories/chat-session.repository';
import { RetrievalService } from '@/lib/rag/retrieval.service';
import type { SiteChunkRepository } from '@/lib/repositories/site-chunk.repository';

class FakeAiClient implements AiClient {
  public receivedParams: StreamAnswerParams[] = [];

  constructor(private readonly chunks: string[] | (() => AsyncGenerator<string>)) {}

  async *streamAnswer(params: StreamAnswerParams): AsyncGenerator<string> {
    this.receivedParams.push(params);
    if (typeof this.chunks === 'function') {
      yield* this.chunks();
      return;
    }
    for (const chunk of this.chunks) {
      yield chunk;
    }
  }

  // Not exercised by ChatService's default (no-RAG) tests — present
  // purely to satisfy the AiClient interface. Tests exercising the RAG
  // path construct their own FakeAiClient variant with a real
  // embedTexts implementation (see the "with RAG" describe block below).
  async suggestQuestions(): Promise<string[]> {
    return [];
  }

  async embedTexts(): Promise<number[][]> {
    return [];
  }

  // Not exercised by ChatService (which never calls extraction) — present
  // purely to satisfy the AiClient interface.
  async extractStructuredData(): Promise<Record<string, string>[]> {
    return [];
  }
}

type FakeSession = ChatSessionWithHistory;

class FakeChatSessionRepository implements ChatSessionRepository {
  private sessions = new Map<string, FakeSession>();
  public addedMessages: Array<{ sessionId: string; role: string; content: string }> = [];
  private nextId = 1;

  async create(siteId: string, userId?: string | null): Promise<FakeSession> {
    const id = `session-${this.nextId++}`;
    const session = {
      id,
      siteId,
      userId: userId ?? null,
      isShared: false,
      shareSlug: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      site: {
        id: siteId,
        url: 'https://example.com',
        title: 'Example Domain',
        markdown: 'Example page content.',
        wordCount: 3,
        scrapedAt: new Date(),
        expiresAt: null,
        suggestedQuestions: [],
      },
      messages: [],
      additionalSources: [],
    } as unknown as FakeSession;
    this.sessions.set(id, session);
    return session;
  }

  async findWithHistory(sessionId: string): Promise<FakeSession | null> {
    return this.sessions.get(sessionId) ?? null;
  }

  async findByUser(userId: string): Promise<FakeSession[]> {
    return Array.from(this.sessions.values()).filter(
      (session) => (session as unknown as { userId: string | null }).userId === userId,
    );
  }

  async addMessage(
    sessionId: string,
    role: 'user' | 'assistant',
    content: string,
    sources?: Array<{ index: number; siteUrl: string; siteTitle: string | null; snippet: string }>,
  ): Promise<void> {
    this.addedMessages.push({ sessionId, role, content });
    const session = this.sessions.get(sessionId);
    if (session) {
      (session.messages as unknown[]).push({
        id: `msg-${this.addedMessages.length}`,
        sessionId,
        role,
        content,
        sources: sources ?? null,
        createdAt: new Date(),
      });
    }
  }

  async addSource(sessionId: string, siteId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    (session.additionalSources as unknown[]).push({
      id: `source-${sessionId}-${siteId}`,
      sessionId,
      siteId,
      site: {
        id: siteId,
        url: `https://example.com/${siteId}`,
        title: null,
        markdown: '',
        wordCount: 0,
        scrapedAt: new Date(),
        expiresAt: null,
        suggestedQuestions: [],
      },
      createdAt: new Date(),
    });
  }

  async enableSharing(sessionId: string): Promise<string> {
    const session = this.sessions.get(sessionId);
    const existingSlug = (session as unknown as { shareSlug?: string } | undefined)?.shareSlug;
    if (existingSlug) return existingSlug;

    const slug = `slug-${sessionId}`;
    if (session) {
      (session as unknown as { shareSlug: string; isShared: boolean }).shareSlug = slug;
      (session as unknown as { shareSlug: string; isShared: boolean }).isShared = true;
    }
    return slug;
  }

  async findByShareSlug(slug: string): Promise<FakeSession | null> {
    for (const session of this.sessions.values()) {
      const s = session as unknown as { shareSlug?: string; isShared?: boolean };
      if (s.shareSlug === slug && s.isShared) return session;
    }
    return null;
  }

  async delete(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  has(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }
}

async function collect(gen: AsyncGenerator<string>): Promise<string> {
  let out = '';
  for await (const chunk of gen) out += chunk;
  return out;
}

describe('ChatService', () => {
  it('throws SESSION_NOT_FOUND for an unknown session id, without calling the AI client', async () => {
    const ai = new FakeAiClient(['hello']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    await expect(service.ask('does-not-exist', 'q1').next()).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    });
    await expect(service.ask('does-not-exist', 'q2').next()).rejects.toBeInstanceOf(ChatError);
    expect(ai.receivedParams).toHaveLength(0);
  });

  it('streams the answer and persists both the question and the full answer', async () => {
    const ai = new FakeAiClient(['Hel', 'lo', ' there!']);
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    const service = new ChatService(ai, repo);

    const answer = await collect(service.ask(session.id, 'What is this page about?'));

    expect(answer).toBe('Hello there!');
    expect(repo.addedMessages).toEqual([
      { sessionId: session.id, role: 'user', content: 'What is this page about?' },
      { sessionId: session.id, role: 'assistant', content: 'Hello there!' },
    ]);
  });

  it('grounds the AI call using the system instruction built from the site content', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    const service = new ChatService(ai, repo);

    await collect(service.ask(session.id, 'Summarize this'));

    expect(ai.receivedParams).toHaveLength(1);
    expect(ai.receivedParams[0]?.systemInstruction).toContain('Example Domain');
    expect(ai.receivedParams[0]?.question).toBe('Summarize this');
  });

  it('passes prior conversation turns as history on a second question', async () => {
    const ai = new FakeAiClient(['second answer']);
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    await repo.addMessage(session.id, 'user', 'first question');
    await repo.addMessage(session.id, 'assistant', 'first answer');

    const service = new ChatService(ai, repo);
    await collect(service.ask(session.id, 'second question'));

    expect(ai.receivedParams[0]?.history).toEqual([
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'first answer' },
    ]);
  });

  it('wraps an AiError as a ChatError with code AI_ERROR', async () => {
    const ai = new FakeAiClient(async function* () {
      throw new AiError('model unavailable');
    });
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    const service = new ChatService(ai, repo);

    await expect(collect(service.ask(session.id, 'question'))).rejects.toMatchObject({
      code: 'AI_ERROR',
      message: 'model unavailable',
    });
  });

  it('wraps a non-AiError thrown from the AI client with a generic AI_ERROR message', async () => {
    const ai = new FakeAiClient(async function* () {
      throw new TypeError('something unrelated broke');
    });
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    const service = new ChatService(ai, repo);

    await expect(collect(service.ask(session.id, 'question'))).rejects.toMatchObject({
      code: 'AI_ERROR',
      message: 'The AI response failed unexpectedly.',
    });
  });

  it('still persists a partial answer if the stream is interrupted mid-way', async () => {
    const ai = new FakeAiClient(async function* () {
      yield 'partial ';
      yield 'answer';
      throw new AiError('connection dropped');
    });
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    const service = new ChatService(ai, repo);

    await expect(collect(service.ask(session.id, 'question'))).rejects.toBeTruthy();

    const assistantMessage = repo.addedMessages.find((m) => m.role === 'assistant');
    expect(assistantMessage?.content).toBe('partial answer');
  });

  it('always records the user question even if the AI call fails immediately', async () => {
    const ai = new FakeAiClient(async function* () {
      throw new AiError('down');
    });
    const repo = new FakeChatSessionRepository();
    const session = await repo.create('site-1');
    const service = new ChatService(ai, repo);

    await expect(collect(service.ask(session.id, 'will this be saved?'))).rejects.toBeTruthy();

    expect(repo.addedMessages).toContainEqual({
      sessionId: session.id,
      role: 'user',
      content: 'will this be saved?',
    });
  });

  it('links a new session to a user when signed in', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    const session = await service.createSession('site-1', 'user-42');

    expect((session as unknown as { userId: string | null }).userId).toBe('user-42');
  });

  it('creates a guest (unlinked) session when no user id is given', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    const session = await service.createSession('site-1');

    expect((session as unknown as { userId: string | null }).userId).toBeNull();
  });

  it("lists only a specific user's sessions", async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    await service.createSession('site-1', 'user-a');
    await service.createSession('site-2', 'user-b');
    await service.createSession('site-3', 'user-a');
    await service.createSession('site-4'); // guest session, should never appear

    const sessions = await service.listSessionsForUser('user-a');

    expect(sessions).toHaveLength(2);
    expect(sessions.map((s) => s.siteId)).toEqual(['site-1', 'site-3']);
  });

  it('fetches a single session by id, including any prior messages', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);
    const created = await service.createSession('site-1');
    await repo.addMessage(created.id, 'user', 'hi');

    const fetched = await service.getSession(created.id);

    expect(fetched.id).toBe(created.id);
    expect(fetched.messages).toHaveLength(1);
  });

  it('throws SESSION_NOT_FOUND from getSession for an unknown id', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    await expect(service.getSession('nope')).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    });
  });

  it('rejects a question over the length limit before calling the AI client', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);
    const session = await service.createSession('site-1');

    const hugeQuestion = 'a'.repeat(4001);
    await expect(service.ask(session.id, hugeQuestion).next()).rejects.toMatchObject({
      code: 'INVALID_INPUT',
    });
    expect(ai.receivedParams).toHaveLength(0);
  });

  it('allows a question right at the length limit', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);
    const session = await service.createSession('site-1');

    const maxLengthQuestion = 'a'.repeat(4000);
    await expect(service.ask(session.id, maxLengthQuestion).next()).resolves.toBeTruthy();
  });

  it('enables sharing and returns a slug that resolves back to the same session', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);
    const session = await service.createSession('site-1');

    const slug = await service.enableSharing(session.id);
    const shared = await service.getSharedSession(slug);

    expect(shared.id).toBe(session.id);
  });

  it('returns the same slug if sharing is enabled twice (idempotent)', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);
    const session = await service.createSession('site-1');

    const first = await service.enableSharing(session.id);
    const second = await service.enableSharing(session.id);

    expect(first).toBe(second);
  });

  it('throws SESSION_NOT_FOUND when trying to share a nonexistent session', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    await expect(service.enableSharing('nope')).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    });
  });

  it('throws SESSION_NOT_FOUND for an unshared or nonexistent slug', async () => {
    const ai = new FakeAiClient(['ok']);
    const repo = new FakeChatSessionRepository();
    const service = new ChatService(ai, repo);

    await expect(service.getSharedSession('made-up-slug')).rejects.toMatchObject({
      code: 'SESSION_NOT_FOUND',
    });
  });

  describe('session ownership', () => {
    it('getSession throws SESSION_NOT_FOUND for a different signed-in user than the owner', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      await expect(service.getSession(session.id, 'user-b')).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
    });

    it('getSession succeeds for the owning user', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      await expect(service.getSession(session.id, 'user-a')).resolves.toMatchObject({
        id: session.id,
      });
    });

    it('getSession succeeds for a guest (unowned) session regardless of requester', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1');

      await expect(service.getSession(session.id, 'anyone')).resolves.toMatchObject({
        id: session.id,
      });
      await expect(service.getSession(session.id, null)).resolves.toMatchObject({
        id: session.id,
      });
    });

    it('ask throws SESSION_NOT_FOUND for a non-owner and never calls the AI client', async () => {
      const ai = new FakeAiClient(['should not be reached']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      await expect(service.ask(session.id, 'question', 'user-b').next()).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
      expect(ai.receivedParams).toHaveLength(0);
    });

    it('ask succeeds for the owning user', async () => {
      const ai = new FakeAiClient(['answer']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      const answer = await collect(service.ask(session.id, 'question', 'user-a'));
      expect(answer).toBe('answer');
    });

    it('enableSharing throws SESSION_NOT_FOUND for a non-owner', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      await expect(service.enableSharing(session.id, 'user-b')).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
    });

    it('enableSharing succeeds for a guest session with no requester', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1');

      await expect(service.enableSharing(session.id)).resolves.toEqual(expect.any(String));
    });
  });

  describe('with RAG (a real RetrievalService, not just an isolated mock)', () => {
    class FakeChunkAiClient implements AiClient {
      constructor(
        private readonly answerChunks: string[],
        private readonly chunkEmbedding: number[] = [1, 0, 0],
        private readonly questionEmbedding: number[] = [0.9, 0.1, 0],
      ) {}
      public receivedInstruction: string | undefined;

      async *streamAnswer(params: StreamAnswerParams): AsyncGenerator<string> {
        this.receivedInstruction = params.systemInstruction;
        for (const chunk of this.answerChunks) yield chunk;
      }
      async suggestQuestions(): Promise<string[]> {
        return [];
      }
      async embedTexts(params: { texts: string[]; taskType: string }): Promise<number[][]> {
        return params.taskType === 'RETRIEVAL_QUERY'
          ? [this.questionEmbedding]
          : params.texts.map(() => this.chunkEmbedding);
      }
      async extractStructuredData(): Promise<Record<string, string>[]> {
        return [];
      }
    }

    class FakeSiteChunkRepo {
      private chunks: Array<{
        id: string;
        siteId: string;
        index: number;
        content: string;
        embedding: number[];
      }> = [];

      async hasChunks(siteId: string) {
        return this.chunks.some((c) => c.siteId === siteId);
      }
      async createMany(
        input: Array<{ siteId: string; index: number; content: string; embedding: number[] }>,
      ) {
        for (const c of input) this.chunks.push({ id: `c${this.chunks.length}`, ...c });
      }
      async findBySiteIds(siteIds: string[]) {
        return this.chunks.filter((c) => siteIds.includes(c.siteId));
      }
    }

    it('uses the grounded-excerpts prompt and attaches citations when retrieval finds a match', async () => {
      const ai = new FakeChunkAiClient(['The answer is here[1].']);
      const repo = new FakeChatSessionRepository();
      const chunkRepo = new FakeSiteChunkRepo();
      const retrieval = new RetrievalService(ai, chunkRepo as unknown as SiteChunkRepository);
      const service = new ChatService(ai, repo, retrieval);

      const session = await service.createSession('site-1');
      await retrieval.ensureIndexed({ id: 'site-1', markdown: 'Real page content here.' });

      const answer = await collect(service.ask(session.id, 'a question?'));

      // The visible answer text is clean — the trailing NUL+JSON marker
      // isn't part of what a person would see.
      expect(answer.startsWith('The answer is here[1].')).toBe(true);
      expect(answer).toContain('\u0000');
      const sourcesJson = answer.slice(answer.indexOf('\u0000') + 1);
      const sources = JSON.parse(sourcesJson).sources;
      expect(sources).toHaveLength(1);
      expect(sources[0]).toMatchObject({
        index: 1,
        siteUrl: 'https://example.com',
        siteTitle: 'Example Domain',
        snippet: 'Real page content here.',
        chunkIndex: 0,
      });
      // Cosine similarity between [0.9, 0.1, 0] and [1, 0, 0] — computed,
      // not a literal, so checked with a tolerance rather than toEqual.
      expect(sources[0].similarity).toBeCloseTo(0.9939, 3);

      expect(ai.receivedInstruction).toContain('--- EXCERPTS ---');
      expect(ai.receivedInstruction).not.toContain('--- PAGE:');
    });

    it('falls back to the full-page prompt when retrieval finds nothing (no chunks indexed)', async () => {
      const ai = new FakeChunkAiClient(['A plain answer, no citations needed.']);
      const repo = new FakeChatSessionRepository();
      const chunkRepo = new FakeSiteChunkRepo();
      const retrieval = new RetrievalService(ai, chunkRepo as unknown as SiteChunkRepository);
      const service = new ChatService(ai, repo, retrieval);

      const session = await service.createSession('site-1');
      // Deliberately skip retrieval.ensureIndexed() — no chunks exist.

      const answer = await collect(service.ask(session.id, 'a question?'));

      expect(answer).toBe('A plain answer, no citations needed.');
      expect(answer).not.toContain('\u0000');
      expect(ai.receivedInstruction).toContain('--- PAGE:');
      expect(ai.receivedInstruction).not.toContain('--- EXCERPTS ---');
    });

    it('falls back to the full-page prompt when no RetrievalService is provided at all', async () => {
      const ai = new FakeAiClient(['answer, no RAG configured']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo); // no third arg

      const session = await service.createSession('site-1');
      const answer = await collect(service.ask(session.id, 'a question?'));

      expect(answer).toBe('answer, no RAG configured');
    });

    it('does not attach a sources marker when the answer cites nothing, even with RAG active', async () => {
      const ai = new FakeChunkAiClient(['An answer that cites nothing.']);
      const repo = new FakeChatSessionRepository();
      const chunkRepo = new FakeSiteChunkRepo();
      const retrieval = new RetrievalService(ai, chunkRepo as unknown as SiteChunkRepository);
      const service = new ChatService(ai, repo, retrieval);

      const session = await service.createSession('site-1');
      await retrieval.ensureIndexed({ id: 'site-1', markdown: 'Real page content here.' });

      const answer = await collect(service.ask(session.id, 'a question?'));
      expect(answer).toBe('An answer that cites nothing.');
    });
  });

  describe('addSource', () => {
    it('links an additional site to an existing session', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1');

      await service.addSource(session.id, 'site-2');

      const updated = await service.getSession(session.id);
      expect(updated.additionalSources.map((s) => s.siteId)).toContain('site-2');
    });

    it('throws SESSION_NOT_FOUND for a non-owner', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      await expect(service.addSource(session.id, 'site-2', 'user-b')).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
    });
  });

  describe('deleteSession', () => {
    it('deletes an existing session', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1');

      await service.deleteSession(session.id);

      expect(repo.has(session.id)).toBe(false);
      await expect(service.getSession(session.id)).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
    });

    it('lets a guest (no owner) delete a session with no owner', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1'); // no userId — a guest session

      await service.deleteSession(session.id, null);

      expect(repo.has(session.id)).toBe(false);
    });

    it('throws SESSION_NOT_FOUND for a non-owner, and does not delete the session', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);
      const session = await service.createSession('site-1', 'user-a');

      await expect(service.deleteSession(session.id, 'user-b')).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
      expect(repo.has(session.id)).toBe(true);
    });

    it('throws SESSION_NOT_FOUND for an id that never existed', async () => {
      const ai = new FakeAiClient(['ok']);
      const repo = new FakeChatSessionRepository();
      const service = new ChatService(ai, repo);

      await expect(service.deleteSession('does-not-exist')).rejects.toMatchObject({
        code: 'SESSION_NOT_FOUND',
      });
    });
  });
});

it('reuses an unanswered question on retry without feeding it to the model twice', async () => {
  const ai = new FakeAiClient(['ok']);
  const repo = new FakeChatSessionRepository();
  const session = await repo.create('site-1');
  await repo.addMessage(session.id, 'user', 'question');
  await collect(new ChatService(ai, repo).ask(session.id, 'question', null, undefined, true));
  expect(ai.receivedParams[0]?.history).toEqual([]);
  expect(repo.addedMessages.map((m) => m.role)).toEqual(['user', 'assistant']);
});

it('bounds the context for long sessions without losing stored turns', async () => {
  const ai = new FakeAiClient(['ok']);
  const repo = new FakeChatSessionRepository();
  const session = await repo.create('site-1');
  for (let i = 0; i < 40; i++)
    await repo.addMessage(session.id, i % 2 ? 'assistant' : 'user', 'x'.repeat(3000));
  await collect(new ChatService(ai, repo).ask(session.id, 'question'));
  expect(ai.receivedParams[0]?.history).toHaveLength(8);
  expect(repo.addedMessages).toHaveLength(42);
});
