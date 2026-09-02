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
  findFreshByUrl(url: string): Promise<ScrapedSite | null>;
  upsert(input: UpsertScrapedSiteInput): Promise<ScrapedSite>;
  deleteExpired(): Promise<number>;
  /**
   * Separate from upsert() deliberately: suggestions are generated in a
   * follow-up AI call *after* the scrape completes (see
   * SuggestionService), not derivable at scrape time, so there's no
   * natural moment to bundle them into the initial upsert() write.
   */
  setSuggestedQuestions(id: string, questions: string[]): Promise<void>;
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
  async findFreshByUrl(url: string): Promise<ScrapedSite | null> {
    const site = await prisma.scrapedSite.findUnique({ where: { url } });
    if (!site) return null;
    if (site.expiresAt && site.expiresAt.getTime() < Date.now()) return null;
    return site;
  }

  async upsert(input: UpsertScrapedSiteInput): Promise<ScrapedSite> {
    const expiresAt = new Date(Date.now() + DEFAULT_CACHE_TTL_MS);

    return prisma.scrapedSite.upsert({
      where: { url: input.url },
      create: { ...input, expiresAt },
      update: { ...input, expiresAt, scrapedAt: new Date() },
    });
  }

  async setSuggestedQuestions(id: string, questions: string[]): Promise<void> {
    await prisma.scrapedSite.update({ where: { id }, data: { suggestedQuestions: questions } });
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

  /**
   * Deletes rows whose cache TTL has already passed. findFreshByUrl()
   * above already treats an expired row as a cache miss, so this doesn't
   * change any *behavior* — it reclaims storage for rows that were
   * already functionally dead, since nothing was ever deleting them.
   * Called on a schedule by `GET /api/cron/purge-expired-sites` (see
   * vercel.json). Returns the number of rows removed, purely for
   * logging/observability.
   */
  async deleteExpired(): Promise<number> {
    const { count } = await prisma.scrapedSite.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    return count;
  }
}
