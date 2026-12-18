import { buildSystemInstruction, buildGroundedPromptFromChunks } from '@/lib/ai/prompt';
import { AiError, type AiClient, type ChatTurn } from '@/lib/ai/types';
import type {
  ChatSessionRepository,
  ChatSessionWithHistory,
  MessageSource,
} from '@/lib/repositories/chat-session.repository';
import type { RetrievalService, RetrievedChunk } from '@/lib/rag/retrieval.service';
import { buildCitedSources, type SiteLookup } from '@/lib/rag/citations';
import { ChatError } from './types';

/**
 * Orchestrates a single chat turn: load the session (site content + prior
 * messages) -> build a grounded prompt -> stream the answer -> persist both
 * the user's question and the assistant's full answer.
 *
 * Framework-agnostic by construction: takes an AiClient and a
 * ChatSessionRepository as constructor params rather than importing the
 * Gemini SDK or Prisma directly, so it's fully unit-testable with fakes.
 */
export class ChatService {
  /**
   * Generous enough for any real question, but blocks someone from
   * pasting megabytes of text into the question field — that would
   * otherwise pass straight through to the Gemini call with no limit,
   * inflating cost and risking hitting the model's context ceiling
   * alongside the page content already in the prompt.
   */
  private static readonly MAX_QUESTION_LENGTH = 4000;

  constructor(
    private readonly aiClient: AiClient,
    private readonly sessionRepository: ChatSessionRepository,
    // Optional and defaulting to undefined rather than required: every
    // existing constructor call site (and the ~25 unit tests built
    // against the two-arg constructor) keeps working completely
    // unchanged, getting the pre-RAG full-page-context behavior exactly
    // as before. Passing a RetrievalService is what opts a route into
    // RAG + citations — see ask() below for the fallback logic when it's
    // absent, or present but finds nothing.
    private readonly retrievalService?: RetrievalService,
  ) {}

  async createSession(siteId: string, userId?: string | null): Promise<ChatSessionWithHistory> {
    return this.sessionRepository.create(siteId, userId);
  }

  async getSession(
    sessionId: string,
    requestingUserId?: string | null,
  ): Promise<ChatSessionWithHistory> {
    const session = await this.sessionRepository.findWithHistory(sessionId);
    if (!session) {
      throw new ChatError('SESSION_NOT_FOUND', `No chat session found for id "${sessionId}".`);
    }
    this.assertOwnership(session, requestingUserId);
    return session;
  }

  async listSessionsForUser(userId: string): Promise<ChatSessionWithHistory[]> {
    return this.sessionRepository.findByUser(userId);
  }

  async enableSharing(sessionId: string, requestingUserId?: string | null): Promise<string> {
    // Confirms the session actually exists (and is owned by this
    // requester, if it has an owner) first, so callers get a clean
    // SESSION_NOT_FOUND instead of a confusing downstream Prisma error.
    await this.getSession(sessionId, requestingUserId);
    return this.sessionRepository.enableSharing(sessionId);
  }

  /**
   * Adds another scraped page to a session's retrievable corpus, for
   * "whole-site chat". Ownership-checked the same way every other
   * session-mutating method is — see assertOwnership() below.
   */
  async addSource(
    sessionId: string,
    siteId: string,
    requestingUserId?: string | null,
  ): Promise<void> {
    await this.getSession(sessionId, requestingUserId);
    await this.sessionRepository.addSource(sessionId, siteId);
  }

  /**
   * Deletes a session outright — ownership-checked the same way every
   * other session-mutating method is. Everything that points at the
   * session (messages, additional/crawled sources, crawl jobs) is
   * cleaned up by the database's own cascade constraints once the
   * session row itself is gone — see ChatSessionRepository.delete's doc
   * comment for why that's a single delete, not a manual multi-step
   * cleanup, and why the session's primary ScrapedSite is deliberately
   * left alone.
   */
  async deleteSession(sessionId: string, requestingUserId?: string | null): Promise<void> {
    await this.getSession(sessionId, requestingUserId);
    await this.sessionRepository.delete(sessionId);
  }

  /**
   * A session created while signed in belongs to that user. Anyone else —
   * including a *different* signed-in user who merely learned the session
   * id — gets the same SESSION_NOT_FOUND a genuinely missing session would
   * produce, rather than a 403 that would confirm the session exists.
   *
   * Guest sessions (no userId) have no owner to check against, so they
   * stay reachable by anyone who knows the id. That's an intentional,
   * documented trade-off (see docs/security-checklist.md) — guest mode has
   * no identity to check ownership against in the first place — not an
   * oversight left over from tightening this for signed-in users.
   */
  private assertOwnership(session: ChatSessionWithHistory, requestingUserId?: string | null): void {
    if (session.userId && session.userId !== requestingUserId) {
      throw new ChatError('SESSION_NOT_FOUND', `No chat session found for id "${session.id}".`);
    }
  }

  async getSharedSession(slug: string): Promise<ChatSessionWithHistory> {
    const session = await this.sessionRepository.findByShareSlug(slug);
    if (!session) {
      throw new ChatError('SESSION_NOT_FOUND', `No shared conversation found for this link.`);
    }
    return session;
  }

  async *ask(
    sessionId: string,
    question: string,
    requestingUserId?: string | null,
    signal?: AbortSignal,
  ): AsyncGenerator<string> {
    if (question.length > ChatService.MAX_QUESTION_LENGTH) {
      throw new ChatError(
        'INVALID_INPUT',
        `Question is too long (max ${ChatService.MAX_QUESTION_LENGTH} characters).`,
      );
    }

    const session = await this.sessionRepository.findWithHistory(sessionId);
    if (!session) {
      throw new ChatError('SESSION_NOT_FOUND', `No chat session found for id "${sessionId}".`);
    }
    this.assertOwnership(session, requestingUserId);

    // RAG path: retrieve the most relevant chunks across the session's
    // primary site plus any additional crawled sources. Falls back to the
    // original full-page-context prompt whenever there's no
    // RetrievalService at all, or one is present but retrieval comes back
    // empty (nothing indexed yet, embedding call failed, or nothing
    // scored above the similarity floor) — RAG is a strict enhancement
    // over the original behavior, never a replacement that can leave a
    // session worse off than before this feature existed.
    let retrievedChunks: RetrievedChunk[] = [];
    const siteLookup = new Map<string, SiteLookup>([
      [session.site.id, { url: session.site.url, title: session.site.title }],
    ]);
    for (const source of session.additionalSources) {
      siteLookup.set(source.site.id, { url: source.site.url, title: source.site.title });
    }

    if (this.retrievalService) {
      const siteIds = [session.siteId, ...session.additionalSources.map((s) => s.siteId)];
      retrievedChunks = await this.retrievalService.retrieveRelevantChunks(siteIds, question);
    }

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

    const history: ChatTurn[] = session.messages.map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: message.content,
    }));

    signal?.throwIfAborted();
    // Persist the question before calling the model, so it's not lost if
    // the AI call fails — the user's side of the conversation is always
    // recorded regardless of what happens next.
    await this.sessionRepository.addMessage(sessionId, 'user', question);

    let fullAnswer = '';
    let sources: MessageSource[] = [];
    try {
      for await (const chunk of this.aiClient.streamAnswer({
        signal,
        systemInstruction,
        history,
        question,
      })) {
        fullAnswer += chunk;
        yield chunk;
      }
    } catch (err) {
      throw err instanceof AiError
        ? new ChatError('AI_ERROR', err.message, err)
        : new ChatError('AI_ERROR', 'The AI response failed unexpectedly.', err);
    } finally {
      // Persist whatever was generated even on a partial/interrupted
      // stream, so a cut-off answer isn't silently lost from history.
      if (fullAnswer.trim().length > 0) {
        if (retrievedChunks.length > 0) {
          sources = buildCitedSources(fullAnswer, retrievedChunks, siteLookup);
        }
        await this.sessionRepository.addMessage(
          sessionId,
          'assistant',
          fullAnswer,
          sources.length > 0 ? sources : undefined,
        );
      }
    }

    // A trailing, NUL-prefixed control chunk carrying citation metadata —
    // appended to the same plain-text stream rather than requiring a
    // second round-trip request or a new wire protocol. NUL can't appear
    // in real answer text, so the client can reliably split "everything
    // before the first NUL is the answer, everything after is JSON" with
    // zero risk of misinterpreting real content. Only sent when there's
    // something to send — most turns have no citations at all (a
    // conversational question, or one retrieval didn't find grounds for).
    if (sources.length > 0) {
      yield `\u0000${JSON.stringify({ sources })}`;
    }
  }
}
