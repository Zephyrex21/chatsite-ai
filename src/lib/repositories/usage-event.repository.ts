import { prisma } from './db';

export interface UsageSummary {
  geminiCallsAllTime: number;
  geminiCallsLast24h: number;
  estimatedTokensAllTime: number;
  estimatedTokensLast24h: number;
  firecrawlScrapesAllTime: number;
  firecrawlScrapesLast24h: number;
  cacheHitsAllTime: number;
  cacheHitsLast24h: number;
  /** Percentage 0-100, rounded — null when there's no scrape data yet at all (avoids a misleading "0%"). */
  cacheHitRateAllTime: number | null;
  cacheHitRateLast24h: number | null;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Logs and aggregates the events backing the admin usage/cost
 * dashboard. See UsageEvent's schema doc comment for the two honest
 * scope limits (estimated, not exact, tokens; only the primary
 * chat/scrape paths instrumented) — this repository just stores and
 * counts whatever it's given, it doesn't make those calls more accurate
 * than they are.
 */
export class UsageEventRepository {
  async logGeminiChat(estimatedTokens: number): Promise<void> {
    await prisma.usageEvent.create({
      data: { type: 'gemini_chat', estimatedTokens },
    });
  }

  async logFirecrawlScrape(fromCache: boolean): Promise<void> {
    await prisma.usageEvent.create({
      data: { type: 'firecrawl_scrape', fromCache },
    });
  }

  async getSummary(): Promise<UsageSummary> {
    const since24h = new Date(Date.now() - ONE_DAY_MS);

    const [
      geminiAllTime,
      geminiLast24h,
      scrapesAllTime,
      scrapesLast24h,
      cacheHitsAllTime,
      cacheHitsLast24h,
    ] = await prisma.$transaction([
      prisma.usageEvent.aggregate({
        where: { type: 'gemini_chat' },
        _count: { _all: true },
        _sum: { estimatedTokens: true },
      }),
      prisma.usageEvent.aggregate({
        where: { type: 'gemini_chat', createdAt: { gte: since24h } },
        _count: { _all: true },
        _sum: { estimatedTokens: true },
      }),
      prisma.usageEvent.count({ where: { type: 'firecrawl_scrape' } }),
      prisma.usageEvent.count({
        where: { type: 'firecrawl_scrape', createdAt: { gte: since24h } },
      }),
      prisma.usageEvent.count({ where: { type: 'firecrawl_scrape', fromCache: true } }),
      prisma.usageEvent.count({
        where: { type: 'firecrawl_scrape', fromCache: true, createdAt: { gte: since24h } },
      }),
    ]);

    return {
      geminiCallsAllTime: geminiAllTime._count._all,
      geminiCallsLast24h: geminiLast24h._count._all,
      estimatedTokensAllTime: geminiAllTime._sum.estimatedTokens ?? 0,
      estimatedTokensLast24h: geminiLast24h._sum.estimatedTokens ?? 0,
      firecrawlScrapesAllTime: scrapesAllTime,
      firecrawlScrapesLast24h: scrapesLast24h,
      cacheHitsAllTime,
      cacheHitsLast24h,
      cacheHitRateAllTime: cacheHitRate(cacheHitsAllTime, scrapesAllTime),
      cacheHitRateLast24h: cacheHitRate(cacheHitsLast24h, scrapesLast24h),
    };
  }
}

function cacheHitRate(hits: number, total: number): number | null {
  if (total === 0) return null;
  return Math.round((hits / total) * 100);
}
