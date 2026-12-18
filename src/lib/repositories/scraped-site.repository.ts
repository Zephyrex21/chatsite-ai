import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { ScrapedSite } from '@prisma/client';
import { prisma } from './db';

const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface UpsertScrapedSiteInput {
  url: string;
  title: string | null;
  markdown: string;
  wordCount: number;
}

/**
 * Abstraction over ScrapedSite persistence. The scraping service depends on
 * this interface, not on Prisma directly, so tests can substitute an
 * in-memory fake instead of needing a real database.
 */
export interface ScrapedSiteRepository {
  /** Upsert atomically records changed pages and clears their old index. */
  readonly invalidatesOnChange?: boolean;
  findFreshByUrl(url: string): Promise<ScrapedSite | null>;
  upsert(input: UpsertScrapedSiteInput): Promise<ScrapedSite>;
  deleteExpired(): Promise<number>;
  /**
   * Separate from upsert() deliberately: suggestions are generated in a
   * follow-up AI call *after* the scrape completes (see
   * SuggestionService), not derivable at scrape time, so there's no
   * natural moment to bundle them into the initial upsert() write.
   */
  setSuggestedQuestions(id: string, questions: string[], markdown: string): Promise<void>;
  /**
   * Sites worth spending a scheduled recheck's Firecrawl credit on:
   * ones actually linked to at least one session (as the primary site
   * or an additional/compare/crawled source), oldest-checked first. A
   * cached row nobody's session references anymore is just inert cache
   * (the OTHER cron, purge-expired-sites, handles its eventual
   * cleanup) — recrawling it to detect changes nobody will ever see
   * would just be spending credits for no one.
   */
  findSitesNeedingRecheck(limit: number): Promise<ScrapedSite[]>;
  /** Records that RecrawlService found this site's content had genuinely changed. */
  markContentChanged(id: string, changedAt: Date): Promise<void>;
}

export class PrismaScrapedSiteRepository implements ScrapedSiteRepository {
  readonly invalidatesOnChange = true;
  async findFreshByUrl(url: string): Promise<ScrapedSite | null> {
    const site = await prisma.scrapedSite.findUnique({ where: { url } });
    if (!site) return null;
    if (site.expiresAt && site.expiresAt.getTime() < Date.now()) return null;
    return site;
  }

  async upsert(input: UpsertScrapedSiteInput): Promise<ScrapedSite> {
    const expiresAt = new Date(Date.now() + DEFAULT_CACHE_TTL_MS);

    // The upsert locks this URL before we compare the previous and incoming
    // content. Readers see either the old page and index, or the new page
    // with no stale chunks. No network calls are made in the transaction.
    return prisma.$transaction(async (tx) => {
      const prior = await tx.scrapedSite.upsert({
        where: { url: input.url },
        create: { ...input, expiresAt },
        update: { expiresAt, scrapedAt: new Date() },
      });
      const digest = (text: string) =>
        createHash('sha256').update(text.replace(/\s+/g, ' ').trim()).digest('hex');
      const changed = digest(prior.markdown) !== digest(input.markdown);
      if (changed) await tx.siteChunk.deleteMany({ where: { siteId: prior.id } });
      if (
        !changed &&
        prior.title === input.title &&
        prior.wordCount === input.wordCount &&
        prior.markdown === input.markdown
      )
        return prior;
      return tx.scrapedSite.update({
        where: { id: prior.id },
        data: {
          ...input,
          ...(changed ? { suggestedQuestions: [], contentChangedAt: new Date() } : {}),
        },
      });
    });
  }

  async setSuggestedQuestions(id: string, questions: string[], markdown: string): Promise<void> {
    // Ignore a late response generated against an older version.
    await prisma.scrapedSite.updateMany({
      where: { id, markdown },
      data: { suggestedQuestions: questions },
    });
  }

  async findSitesNeedingRecheck(limit: number): Promise<ScrapedSite[]> {
    return prisma.scrapedSite.findMany({
      where: { OR: [{ sessions: { some: {} } }, { sessionSources: { some: {} } }] },
      orderBy: { scrapedAt: 'asc' },
      take: limit,
    });
  }

  async markContentChanged(id: string, changedAt: Date): Promise<void> {
    await prisma.scrapedSite.update({ where: { id }, data: { contentChangedAt: changedAt } });
  }

  // Expiry controls freshness. It must never remove a conversation, its
  // messages, or a linked source. Lock candidates and recheck references
  // in a fresh statement to handle a concurrent session being attached.
  async deleteExpired(): Promise<number> {
    const unused = {
      expiresAt: { lt: new Date() },
      sessions: { none: {} },
      sessionSources: { none: {} },
    };
    return prisma.$transaction(async (tx) => {
      const candidates = await tx.scrapedSite.findMany({
        where: unused,
        select: { id: true },
        take: 500,
      });
      if (!candidates.length) return 0;
      const locked = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM scraped_sites WHERE id IN (${Prisma.join(candidates.map((c) => c.id))}) FOR UPDATE SKIP LOCKED`;
      if (!locked.length) return 0;
      const { count } = await tx.scrapedSite.deleteMany({
        where: { ...unused, id: { in: locked.map((c) => c.id) } },
      });
      return count;
    });
  }
}
