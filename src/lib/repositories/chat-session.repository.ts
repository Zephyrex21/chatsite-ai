import { Prisma } from '@prisma/client';
import { prisma } from './db';

export type ChatSessionWithHistory = Prisma.ChatSessionGetPayload<{
  include: {
    site: true;
    messages: true;
    additionalSources: { include: { site: true } };
  };
}>;

// Session creation already has page metadata and a new chat has no history.
// Avoid fetching the page body and two empty relations inside the insert.
export type CreatedSession = Pick<ChatSessionWithHistory, 'id' | 'userId' | 'siteId'>;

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
  create(siteId: string, userId?: string | null): Promise<CreatedSession>;
  findWithHistory(sessionId: string, recent?: number): Promise<ChatSessionWithHistory | null>;
  findByUser(userId: string): Promise<ChatSessionWithHistory[]>;
  addMessage(
    sessionId: string,
    role: 'user' | 'assistant',
    content: string,
    sources?: MessageSource[],
  ): Promise<void>;
  replaceLastAnswer?(
    sessionId: string,
    id: string,
    previous: string,
    answer: string,
    sources: MessageSource[],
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
  async create(siteId: string, userId?: string | null): Promise<CreatedSession> {
    return prisma.chatSession.create({
      data: { siteId, userId: userId ?? null },
      select: { id: true, userId: true, siteId: true },
    });
  }

  async findWithHistory(
    sessionId: string,
    recent?: number,
  ): Promise<ChatSessionWithHistory | null> {
    const row = await prisma.chatSession.findUnique({
      where: { id: sessionId },
      include: {
        ...CHAT_SESSION_INCLUDE,
        messages: recent
          ? { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: recent }
          : { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (recent) row?.messages.reverse();
    return row;
  }

  async summaries(
    userId: string,
    limit: number,
    cursor: string | null,
    query: string,
    preferences?: { pins: Set<string>; names: Map<string, string> },
  ) {
    const pins = preferences?.pins ?? new Set<string>();
    const names = preferences?.names ?? new Map<string, string>();
    const titleMatches = query
      ? [...names]
          .filter(([, name]) => name.toLowerCase().includes(query.toLowerCase()))
          .map(([id]) => id)
      : [];
    const page = (pinned: boolean, count: number, after: string | null) =>
      prisma.chatSession.findMany({
        where: {
          userId,
          ...(pins.size ? { id: pinned ? { in: [...pins] } : { notIn: [...pins] } } : {}),
          ...(query
            ? {
                OR: [
                  { id: { in: titleMatches } },
                  { site: { title: { contains: query, mode: 'insensitive' as const } } },
                  { site: { url: { contains: query, mode: 'insensitive' as const } } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          updatedAt: true,
          site: { select: { url: true, title: true } },
          _count: { select: { messages: true } },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: count,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
    // A cursor in the pinned section continues into ordinary history only once.
    const readingPins = pins.size > 0 && (!cursor || pins.has(cursor));
    const rows = readingPins ? await page(true, limit + 1, cursor) : [];
    if (rows.length <= limit)
      rows.push(...(await page(false, limit + 1 - rows.length, readingPins ? null : cursor)));
    return {
      sessions: rows.slice(0, limit).map(({ _count, ...row }) => ({
        ...row,
        pinned: pins.has(row.id),
        name: names.get(row.id),
        messageCount: _count.messages,
      })),
      nextCursor: rows.length > limit ? rows[limit - 1]?.id : null,
    };
  }

  async revokeShare(sessionId: string, userId: string | null) {
    const { count } = await prisma.chatSession.updateMany({
      where: { id: sessionId, OR: [{ userId: null }, { userId }] },
      data: { shareSlug: null, isShared: false },
    });
    return count > 0;
  }

  async findByUser(userId: string): Promise<ChatSessionWithHistory[]> {
    return prisma.chatSession.findMany({
      where: { userId },
      include: { ...CHAT_SESSION_INCLUDE, messages: { orderBy: { createdAt: 'asc' } } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async replaceLastAnswer(
    sessionId: string,
    id: string,
    previous: string,
    answer: string,
    sources: MessageSource[],
  ) {
    await prisma.$transaction(async (tx) => {
      await tx.chatSession.update({ where: { id: sessionId }, data: { updatedAt: new Date() } });
      const latest = await tx.message.findFirst({
        where: { sessionId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      });
      if (latest?.id !== id) throw new Error('The conversation changed. Reload before retrying.');
      await tx.message.update({
        where: { id, sessionId, role: 'assistant', content: previous },
        data: {
          content: answer,
          sources: sources.length ? sources.map((x) => ({ ...x })) : Prisma.DbNull,
        },
      });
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

function generateShareSlug(): string {
  return crypto.randomUUID().replaceAll('-', '');
}
