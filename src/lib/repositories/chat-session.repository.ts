import type { Prisma } from '@prisma/client';
import { prisma } from './db';

export type ChatSessionWithHistory = Prisma.ChatSessionGetPayload<{
  include: {
    site: true;
    messages: true;
    additionalSources: { include: { site: true } };
  };
}>;

/** What a citation lookup needs from an assistant message's `sources` JSON column. */
export interface MessageSource {
  index: number;
  siteUrl: string;
  siteTitle: string | null;
  snippet: string;
  similarity: number;
  chunkIndex: number;
}

/**
 * Abstraction over ChatSession + Message persistence. ChatService depends
 * on this interface, not Prisma directly, so it can be unit-tested with an
 * in-memory fake instead of a real database.
 */
export interface ChatSessionRepository {
  create(siteId: string, userId?: string | null): Promise<ChatSessionWithHistory>;
  findWithHistory(sessionId: string): Promise<ChatSessionWithHistory | null>;
  findByUser(userId: string): Promise<ChatSessionWithHistory[]>;
  addMessage(
    sessionId: string,
    role: 'user' | 'assistant',
    content: string,
    sources?: MessageSource[],
  ): Promise<void>;
  enableSharing(sessionId: string): Promise<string>;
  findByShareSlug(slug: string): Promise<ChatSessionWithHistory | null>;
  /**
   * Links an additional scraped page to a session for "whole-site chat" —
   * additive to the session's one required primary `site`, never
   * replacing it (see the ChatSessionSource comment in schema.prisma).
   * Safe to call more than once for the same (sessionId, siteId) pair —
   * the unique constraint means a repeat call is a harmless no-op rather
   * than a duplicate row or a thrown error.
   */
  addSource(sessionId: string, siteId: string): Promise<void>;
  /**
   * Deletes a session outright. Everything that points at it — its
   * messages, any additional/crawled sources (ChatSessionSource), and
   * any crawl jobs — cascades via the database's own ON DELETE CASCADE
   * constraints (see each model's relation in schema.prisma), so this is
   * a single delete, not a manual multi-table cleanup. The session's
   * primary ScrapedSite is deliberately left untouched: it's a shared
   * cache keyed by URL, and another session (or another user entirely)
   * may still be chatting against that same scraped page.
   */
  delete(sessionId: string): Promise<void>;
}

const CHAT_SESSION_INCLUDE = {
  site: true,
  additionalSources: { include: { site: true } },
} as const;

export class PrismaChatSessionRepository implements ChatSessionRepository {
  async create(siteId: string, userId?: string | null): Promise<ChatSessionWithHistory> {
    return prisma.chatSession.create({
      data: { siteId, userId: userId ?? null },
      include: { ...CHAT_SESSION_INCLUDE, messages: true },
    });
  }

  async findWithHistory(sessionId: string): Promise<ChatSessionWithHistory | null> {
    return prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: { ...CHAT_SESSION_INCLUDE, messages: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async findByUser(userId: string): Promise<ChatSessionWithHistory[]> {
    return prisma.chatSession.findMany({
      where: { userId },
      include: { ...CHAT_SESSION_INCLUDE, messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async addMessage(
    sessionId: string,
    role: 'user' | 'assistant',
    content: string,
    sources?: MessageSource[],
  ): Promise<void> {
    // A bare `message.create()` never touches the parent ChatSession row,
    // so its `@updatedAt` (which findByUser's "most recent first" sort
    // relies on) would otherwise only reflect creation time — an old
    // session with hours of ongoing activity would never re-sort above a
    // session someone merely just started. The transaction keeps both
    // writes atomic so a failure can't leave the message saved but the
    // session's recency stale.
    await prisma.$transaction([
      prisma.message.create({
        data: {
          sessionId,
          role,
          content,
          // Prisma's generated Json input types require an index
          // signature that a specific named interface like
          // MessageSource never structurally has, even though every
          // field on it is plain JSON-compatible data — a known
          // Prisma+TypeScript gap, not a real type mismatch. The
          // double assertion (through `unknown`) is the standard,
          // narrowly-scoped way past it.
          sources:
            sources && sources.length > 0
              ? (sources as unknown as Prisma.InputJsonValue)
              : undefined,
        },
      }),
      prisma.chatSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } }),
    ]);
  }

  async enableSharing(sessionId: string): Promise<string> {
    const existing = await prisma.chatSession.findUnique({
      where: { id: sessionId },
      select: { shareSlug: true },
    });

    if (existing?.shareSlug) {
      return existing.shareSlug;
    }

    const slug = generateShareSlug();
    await prisma.chatSession.update({
      where: { id: sessionId },
      data: { isShared: true, shareSlug: slug },
    });

    return slug;
  }

  async findByShareSlug(slug: string): Promise<ChatSessionWithHistory | null> {
    return prisma.chatSession.findFirst({
      where: { shareSlug: slug, isShared: true },
      include: { ...CHAT_SESSION_INCLUDE, messages: { orderBy: { createdAt: 'asc' } } },
    });
  }

  async addSource(sessionId: string, siteId: string): Promise<void> {
    await prisma.chatSessionSource.upsert({
      where: { sessionId_siteId: { sessionId, siteId } },
      create: { sessionId, siteId },
      update: {},
    });
  }

  async delete(sessionId: string): Promise<void> {
    await prisma.chatSession.delete({ where: { id: sessionId } });
  }
}

/**
 * Short, URL-safe, unguessable-enough slug for a share link. Not a
 * cryptographic secret (share links are meant to be shareable), just
 * long enough that someone can't enumerate other people's conversations.
 */
function generateShareSlug(): string {
  return Array.from({ length: 12 }, () =>
    'abcdefghijklmnopqrstuvwxyz0123456789'.charAt(Math.floor(Math.random() * 36)),
  ).join('');
}
