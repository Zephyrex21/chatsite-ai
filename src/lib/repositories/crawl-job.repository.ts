import type { CrawlJob, CrawlJobStatus } from '@prisma/client';
import { prisma } from './db';

export interface CreateCrawlJobInput {
  sessionId: string;
  rootUrl: string;
  firecrawlJobId: string;
  pagesLimit: number;
}

export interface CrawlJobProgressUpdate {
  status: CrawlJobStatus;
  pagesFound: number;
  pagesScraped: number;
  errorMessage?: string | null;
}

/**
 * Abstraction over CrawlJob persistence, same reasoning as
 * ScrapedSiteRepository: the crawl service depends on this interface,
 * not on Prisma directly, so it stays unit-testable with an in-memory
 * fake instead of a real database.
 */
export interface CrawlJobRepository {
  create(input: CreateCrawlJobInput): Promise<CrawlJob>;
  findById(id: string): Promise<CrawlJob | null>;
  /**
   * The most recent still-in-progress job for a session, if any — used
   * to make "start a crawl" idempotent. A double-click (or a retried
   * request) on "Crawl entire site" should return the job already
   * running rather than kick off a second Firecrawl job and pay for it
   * twice.
   */
  findActiveBySession(sessionId: string): Promise<CrawlJob | null>;
  updateProgress(id: string, update: CrawlJobProgressUpdate): Promise<CrawlJob>;
}

export class PrismaCrawlJobRepository implements CrawlJobRepository {
  async create(input: CreateCrawlJobInput): Promise<CrawlJob> {
    return prisma.crawlJob.create({ data: input });
  }

  async findById(id: string): Promise<CrawlJob | null> {
    return prisma.crawlJob.findUnique({ where: { id } });
  }

  async findActiveBySession(sessionId: string): Promise<CrawlJob | null> {
    return prisma.crawlJob.findFirst({
      where: { sessionId, status: { in: ['pending', 'scraping'] } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateProgress(id: string, update: CrawlJobProgressUpdate): Promise<CrawlJob> {
    return prisma.crawlJob.update({
      where: { id },
      data: {
        status: update.status,
        pagesFound: update.pagesFound,
        pagesScraped: update.pagesScraped,
        errorMessage: update.errorMessage ?? null,
      },
    });
  }
}
