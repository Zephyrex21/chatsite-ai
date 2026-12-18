import { Prisma } from '@prisma/client';
import { prisma } from './db';

export interface SiteChunkRecord {
  id: string;
  siteId: string;
  index: number;
  content: string;
  embedding: number[];
}

export interface CreateChunkInput {
  siteId: string;
  index: number;
  content: string;
  embedding: number[];
}

export type ScoredChunk = Pick<SiteChunkRecord, 'id' | 'siteId' | 'content' | 'index'> & {
  similarity: number;
};

export interface SiteChunkRepository {
  revision?(ids: string[]): Promise<string>;
  scoreInDatabase?(
    ids: string[],
    vector: number[],
    minimum: number,
  ): Promise<ScoredChunk[] | undefined>;
  /** True if this site has already been chunked+embedded at least once. */
  hasChunks(siteId: string): Promise<boolean>;
  createMany(chunks: CreateChunkInput[], markdown: string): Promise<void>;
  /**
   * Fetches every chunk (with its embedding) across a set of sites in one
   * query — the caller (RetrievalService) then does the actual similarity
   * ranking in application code. Accepting multiple site ids in one call,
   * rather than one call per site, is what lets "whole-site chat" search
   * across several pages' chunks without N separate round-trips.
   */
  findBySiteIds(siteIds: string[]): Promise<SiteChunkRecord[]>;
  /**
   * Clears every chunk for a site — used only when RecrawlService
   * detects the site's content has genuinely changed. Chunks are
   * embedded against the markdown at the time they were created;
   * leaving stale chunks in place after the underlying page changes
   * would mean retrieval keeps returning content that no longer
   * matches what's actually on the page, forever (ensureIndexed only
   * (re)indexes a site with *no* chunks, so this is what makes it
   * re-index after a change instead of silently no-op'ing).
   */
  deleteBySiteId(siteId: string): Promise<void>;
}

export class PrismaSiteChunkRepository implements SiteChunkRepository {
  private vectorAvailable?: boolean;
  async revision(ids: string[]) {
    if (!ids.length) return '';
    // Chunk IDs are immutable. Every successful rebuild gets all-new IDs.
    const rows = await prisma.siteChunk.groupBy({
      by: ['siteId'],
      where: { siteId: { in: ids } },
      _max: { id: true },
      orderBy: { siteId: 'asc' },
    });
    return rows.map((row) => row.siteId + ':' + row._max.id).join(',');
  }

  async scoreInDatabase(ids: string[], vector: number[], minimum: number) {
    if (!ids.length || !vector.length || this.vectorAvailable === false) return undefined;
    // Use an existing pgvector installation only. Keep Float[] storage
    // compatible with ordinary Postgres and deployments without extensions.
    try {
      if (this.vectorAvailable === undefined) {
        const check = await prisma.$queryRaw<
          { available: boolean }[]
        >`SELECT to_regtype('vector') IS NOT NULL AS available`;
        this.vectorAvailable = !!check[0]?.available;
        if (!this.vectorAvailable) return undefined;
      }
      return await prisma.$queryRaw<ScoredChunk[]>`
        SELECT * FROM (
          SELECT id, "siteId", "index", content,
            1 - (embedding::vector <=> ${JSON.stringify(vector)}::vector) AS similarity
          FROM site_chunks
          WHERE "siteId" IN (${Prisma.join(ids)}) AND cardinality(embedding)=${vector.length}
        ) AS scores WHERE similarity >= ${minimum} AND similarity <= 1.00001
        ORDER BY "siteId", "index"`;
    } catch {
      this.vectorAvailable = false;
      return undefined;
    }
  }

  async hasChunks(siteId: string): Promise<boolean> {
    return !!(await prisma.siteChunk.findFirst({ where: { siteId }, select: { id: true } }));
  }

  async createMany(chunks: CreateChunkInput[], markdown: string): Promise<void> {
    if (chunks.length === 0) return;
    const siteId = chunks[0]!.siteId;
    await prisma.$transaction(async (tx) => {
      const live = await tx.$queryRaw<
        { markdown: string }[]
      >`SELECT markdown FROM scraped_sites WHERE id = ${siteId} FOR UPDATE`;
      if (live[0]?.markdown !== markdown) return;
      // A concurrent indexer may have completed during embedding.
      const previous = await tx.siteChunk.findMany({
        where: { siteId },
        orderBy: { index: 'asc' },
        select: { content: true },
      });
      if (
        previous.length === chunks.length &&
        previous.every((row, i) => row.content === chunks[i]?.content)
      )
        return;
      if (previous.length) await tx.siteChunk.deleteMany({ where: { siteId } });
      await tx.siteChunk.createMany({ data: chunks });
    });
  }

  async findBySiteIds(siteIds: string[]): Promise<SiteChunkRecord[]> {
    if (siteIds.length === 0) return [];
    return prisma.siteChunk.findMany({
      where: { siteId: { in: siteIds } },
      orderBy: [{ siteId: 'asc' }, { index: 'asc' }],
    });
  }

  async deleteBySiteId(siteId: string): Promise<void> {
    await prisma.siteChunk.deleteMany({ where: { siteId } });
  }
}
