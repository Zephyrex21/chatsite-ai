// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { PrismaChatSessionRepository } from '@/lib/repositories/chat-session.repository';
import { PrismaScrapedSiteRepository } from '@/lib/repositories/scraped-site.repository';
import { PrismaSiteChunkRepository } from '@/lib/repositories/site-chunk.repository';
import { prisma } from '@/lib/repositories/db';

// This suite invokes cleanup. Only run against a dedicated disposable local cluster.
describe.skipIf(
  process.env.CHECK_LOCAL_DATABASE !== '1' ||
    process.env.DATABASE_URL !== 'postgresql://tester@127.0.0.1:5469/postgres',
)('workspace persistence', () => {
  const sites = new PrismaScrapedSiteRepository(),
    chats = new PrismaChatSessionRepository(),
    chunks = new PrismaSiteChunkRepository();
  const page = () => ({
    url: 'https://example.com/' + crypto.randomUUID(),
    title: 'Example',
    markdown: 'old',
    wordCount: 1,
  });
  it('retains both primary and secondary pages during expired cache cleanup', async () => {
    const [a, b, c] = await Promise.all([
      sites.upsert(page()),
      sites.upsert(page()),
      sites.upsert(page()),
    ]);
    const session = await chats.create(a.id);
    expect(session).toEqual({ id: expect.any(String), siteId: a.id, userId: null });
    await chats.addMessage(session.id, 'user', 'Hello');
    await chats.addSource(session.id, b.id);
    await prisma.scrapedSite.updateMany({
      where: { id: { in: [a.id, b.id, c.id] } },
      data: { expiresAt: new Date(0) },
    });
    await sites.deleteExpired();
    expect(await prisma.scrapedSite.findUnique({ where: { id: c.id } })).toBeNull();
    const kept = await chats.findWithHistory(session.id);
    expect(kept?.messages[0]?.content).toBe('Hello');
    expect(kept?.additionalSources[0]?.siteId).toBe(b.id);
  });
  it('rejects a stale index write and preserves unchanged embeddings', async () => {
    const input = page();
    const site = await sites.upsert(input);
    const rows = [{ siteId: site.id, content: 'old', index: 0, embedding: [1, 0] }];
    await Promise.all([chunks.createMany(rows, 'old'), chunks.createMany(rows, 'old')]);
    await sites.upsert(input);
    expect(await chunks.findBySiteIds([site.id])).toHaveLength(1);
    const rev = await chunks.revision([site.id]);
    expect(rev).toContain(site.id);
    expect(await chunks.scoreInDatabase([site.id], [1, 0], 0.5)).toBeUndefined();
    await sites.setSuggestedQuestions(site.id, ['old?'], 'old');
    await sites.upsert({ ...input, markdown: 'new' });
    await chunks.createMany(rows, 'old');
    await sites.setSuggestedQuestions(site.id, ['wrong?'], 'old');
    expect(await chunks.hasChunks(site.id)).toBe(false);
    expect(await chunks.revision([site.id])).not.toEqual(rev);
    expect((await sites.findFreshByUrl(input.url))?.suggestedQuestions).toEqual([]);
  });
  it('keeps messages and page text out of paginated summaries and invalidates old links', async () => {
    const owner = await prisma.user.create({
      data: { name: 'Test', email: crypto.randomUUID() + '@example.com' },
    });
    const site = await sites.upsert(page());
    const first = await chats.create(site.id, owner.id);
    const second = await chats.create(site.id, owner.id);
    const slug = await chats.enableSharing(second.id);
    expect(await chats.revokeShare(second.id, 'someone-else')).toBe(false);
    expect(await chats.findByShareSlug(slug)).not.toBeNull();
    expect(await chats.revokeShare(second.id, owner.id)).toBe(true);
    expect(await chats.findByShareSlug(slug)).toBeNull();
    expect(await chats.enableSharing(second.id)).not.toBe(slug);
    const list = await chats.summaries(owner.id, 1, null, 'example');
    expect(list.sessions[0]).not.toHaveProperty('messages');
    expect(list.sessions[0]?.site).not.toHaveProperty('markdown');
    expect((await chats.summaries(owner.id, 1, list.nextCursor ?? null, '')).sessions[0]?.id).toBe(
      first.id,
    );
  });

  it('replaces only the current answer and rejects stale changes', async () => {
    const site = await sites.upsert(page());
    const session = await chats.create(site.id);
    await chats.addMessage(session.id, 'user', 'Why?');
    await chats.addMessage(session.id, 'assistant', 'Partial');
    const id = (await chats.findWithHistory(session.id))!.messages.at(-1)!.id;
    await chats.replaceLastAnswer(session.id, id, 'Partial', 'Full', []);
    expect((await chats.findWithHistory(session.id))?.messages.map((m) => m.content)).toEqual([
      'Why?',
      'Full',
    ]);
    await chats.addMessage(session.id, 'user', 'Next');
    await expect(chats.replaceLastAnswer(session.id, id, 'Full', 'Wrong', [])).rejects.toThrow();
  });

  it('orders pins across page boundaries, searches custom titles and isolates accounts', async () => {
    const owner = await prisma.user.create({
      data: { email: crypto.randomUUID() + '@example.com' },
    });
    const site = await sites.upsert(page());
    const first = await chats.create(site.id, owner.id),
      second = await chats.create(site.id, owner.id);
    const guest = await chats.create(site.id);
    const preferences = {
      pins: new Set([first.id, guest.id]),
      names: new Map([
        [first.id, 'Lunar lab'],
        [guest.id, 'Lunar guest'],
      ]),
    };
    const pinned = await chats.summaries(owner.id, 1, null, '', preferences);
    expect(pinned.sessions[0]).toMatchObject({ id: first.id, pinned: true, name: 'Lunar lab' });
    const more = await chats.summaries(owner.id, 1, pinned.nextCursor ?? null, '', preferences);
    expect(more.sessions.map((x) => x.id)).toEqual([second.id]);
    expect(
      (await chats.summaries(owner.id, 10, null, 'LUNAR', preferences)).sessions.map((x) => x.id),
    ).toEqual([first.id]);
  });
});
