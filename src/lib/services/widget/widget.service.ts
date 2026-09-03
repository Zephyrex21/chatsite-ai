import type { Widget } from '@prisma/client';
import { buildSystemInstruction, buildGroundedPromptFromChunks } from '@/lib/ai/prompt';
import { AiError, type AiClient, type ChatTurn } from '@/lib/ai/types';
import type {
  ChatSessionRepository,
  ChatSessionWithHistory,
} from '@/lib/repositories/chat-session.repository';
import type { WidgetRepository } from '@/lib/repositories/widget.repository';
import type { RetrievalService, RetrievedChunk } from '@/lib/rag/retrieval.service';
import { buildCitedSources, type SiteLookup } from '@/lib/rag/citations';

export type WidgetErrorCode =
  'SESSION_NOT_FOUND' | 'WIDGET_NOT_FOUND' | 'ORIGIN_NOT_ALLOWED' | 'AI_ERROR' | 'INVALID_INPUT';

export class WidgetError extends Error {
  readonly code: WidgetErrorCode;
  constructor(code: WidgetErrorCode, message: string) {
    super(message);
    this.name = 'WidgetError';
    this.code = code;
  }
}

export interface WidgetAskTurn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Owns the embeddable-widget feature end to end: creating/managing a
 * widget config for a session the caller owns (signed-in only — see
 * schema.prisma's Widget model comment for why), and answering a
 * question from a public, unauthenticated embed on someone else's
 * website.
 *
 * The public ask() path deliberately isn't built on top of ChatService —
 * it reuses the same prompt-building/retrieval/citation building blocks,
 * but never persists anything: a stranger's widget conversation isn't
 * saved anywhere, and conversation history comes from the caller (the
 * widget script, holding it in the visitor's own browser tab) rather
 * than from stored messages. That's what keeps a public widget from
 * polluting the owner's own chat history — or from being a second,
 * unbounded place per-question storage grows.
 */
export class WidgetService {
  // Deliberately tighter than ChatService's 4000 — a widget question
  // comes from a fully anonymous, unauthenticated visitor, so the
  // acceptable blast radius of "one enormous request" is smaller here.
  private static readonly MAX_QUESTION_LENGTH = 2000;
  // Caller-supplied history is untrusted input from a public endpoint —
  // capped independently of the length ChatService ever produces, so a
  // crafted request can't pad the prompt with an arbitrarily long fake
  // conversation to inflate token cost.
  private static readonly MAX_HISTORY_TURNS = 12;
  private static readonly MAX_HISTORY_TURN_LENGTH = 4000;

  constructor(
    private readonly aiClient: AiClient,
    private readonly widgetRepository: WidgetRepository,
    private readonly sessionRepository: ChatSessionRepository,
    private readonly retrievalService: RetrievalService,
  ) {}

  async createWidget(sessionId: string, userId: string, allowedOrigin: string): Promise<Widget> {
    const session = await this.getOwnedSession(sessionId, userId);
    const existing = await this.widgetRepository.findBySession(session.id);
    if (existing) return existing; // idempotent — one widget per session
    return this.widgetRepository.create({ userId, sessionId: session.id, allowedOrigin });
  }

  async getWidgetForSession(sessionId: string, userId: string): Promise<Widget | null> {
    await this.getOwnedSession(sessionId, userId);
    return this.widgetRepository.findBySession(sessionId);
  }

  async setWidgetActive(sessionId: string, userId: string, isActive: boolean): Promise<Widget> {
    await this.getOwnedSession(sessionId, userId);
    const widget = await this.widgetRepository.findBySession(sessionId);
    if (!widget) {
      throw new WidgetError('WIDGET_NOT_FOUND', 'No widget exists for this session.');
    }
    return this.widgetRepository.setActive(widget.id, isActive);
  }

  async deleteWidget(sessionId: string, userId: string): Promise<void> {
    await this.getOwnedSession(sessionId, userId);
    const widget = await this.widgetRepository.findBySession(sessionId);
    if (!widget) return; // already gone — deleting is idempotent
    await this.widgetRepository.delete(widget.id);
  }

  /** Same ownership semantics as ChatService.getSession — a session you don't own reports as not found, not forbidden. */
  private async getOwnedSession(
    sessionId: string,
    userId: string,
  ): Promise<ChatSessionWithHistory> {
    const session = await this.sessionRepository.findWithHistory(sessionId);
    if (!session || session.userId !== userId) {
      throw new WidgetError('SESSION_NOT_FOUND', `No chat session found for id "${sessionId}".`);
    }
    return session;
  }

  /**
   * Validates a widget is reachable from `origin` at all, BEFORE any
   * retrieval or AI work happens — a disallowed origin never costs a
   * Gemini call. `origin` should be the request's Origin header exactly
   * as sent by the browser, not a caller-parsed value: browsers set this
   * header on cross-origin fetches and don't let page JS override it, so
   * this check can't be defeated from the widget script itself, only by
   * a request that never goes through a real browser (which rate
   * limiting on the calling route handles, not this method).
   */
  async resolveWidget(
    publicKey: string,
    origin: string | null,
  ): Promise<{ widget: Widget; session: ChatSessionWithHistory }> {
    const widget = await this.widgetRepository.findByPublicKey(publicKey);
    if (!widget || !widget.isActive) {
      throw new WidgetError('WIDGET_NOT_FOUND', 'This widget is not available.');
    }
    if (!origin || origin !== widget.allowedOrigin) {
      throw new WidgetError('ORIGIN_NOT_ALLOWED', 'This widget cannot be embedded on this domain.');
    }

    const session = await this.sessionRepository.findWithHistory(widget.sessionId);
    if (!session) {
      throw new WidgetError(
        'SESSION_NOT_FOUND',
        'The content behind this widget is no longer available.',
      );
    }
    return { widget, session };
  }

  /**
   * Answers one question against an already-resolved widget's session.
   * Never persists the question or answer anywhere — see the class doc
   * comment. Streams the answer, then (like ChatService.ask) a trailing
   * NUL-prefixed citation payload if the answer actually cited anything.
   */
  async *ask(
    session: ChatSessionWithHistory,
    question: string,
    history: WidgetAskTurn[],
  ): AsyncGenerator<string> {
    if (question.length > WidgetService.MAX_QUESTION_LENGTH) {
      throw new WidgetError(
        'INVALID_INPUT',
        `Question is too long (max ${WidgetService.MAX_QUESTION_LENGTH} characters).`,
      );
    }

    const siteLookup = new Map<string, SiteLookup>([
      [session.site.id, { url: session.site.url, title: session.site.title }],
    ]);
    for (const source of session.additionalSources) {
      siteLookup.set(source.site.id, { url: source.site.url, title: source.site.title });
    }

    const siteIds = [session.siteId, ...session.additionalSources.map((s) => s.siteId)];
    const retrievedChunks: RetrievedChunk[] = await this.retrievalService.retrieveRelevantChunks(
      siteIds,
      question,
    );

    const systemInstruction =
      retrievedChunks.length > 0
        ? buildGroundedPromptFromChunks(
            retrievedChunks.map((chunk, i) => ({
              index: i + 1,
              siteLabel: siteLookup.get(chunk.siteId)?.url ?? 'source',
              content: chunk.content,
            })),
          )
        : buildSystemInstruction(session.site);

    const trimmedHistory: ChatTurn[] = history
      .slice(-WidgetService.MAX_HISTORY_TURNS)
      .map((turn) => ({
        role: turn.role,
        content: turn.content.slice(0, WidgetService.MAX_HISTORY_TURN_LENGTH),
      }));

    let fullAnswer = '';
    try {
      for await (const chunk of this.aiClient.streamAnswer({
        systemInstruction,
        history: trimmedHistory,
        question,
      })) {
        fullAnswer += chunk;
        yield chunk;
      }
    } catch (err) {
      throw new WidgetError(
        'AI_ERROR',
        err instanceof AiError ? err.message : 'The AI response failed unexpectedly.',
      );
    }

    if (retrievedChunks.length > 0 && fullAnswer.trim().length > 0) {
      const sources = buildCitedSources(fullAnswer, retrievedChunks, siteLookup);
      if (sources.length > 0) {
        yield `\u0000${JSON.stringify({ sources })}`;
      }
    }
  }
}
