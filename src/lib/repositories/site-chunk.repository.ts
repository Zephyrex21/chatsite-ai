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

export interface SiteChunkRepository {
  /** True if this site has already been chunked+embedded at least once. */
  hasChunks(siteId: string): Promise<boolean>;
  createMany(chunks: CreateChunkInput[]): Promise<void>;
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
  async hasChunks(siteId: string): Promise<boolean> {
    const count = await prisma.siteChunk.count({ where: { siteId } });
    return count > 0;
  }

  async createMany(chunks: CreateChunkInput[]): Promise<void> {
    if (chunks.length === 0) return;
    await prisma.siteChunk.createMany({ data: chunks });
  }

  async findBySiteIds(siteIds: string[]): Promise<SiteChunkRecord[]> {
    if (siteIds.length === 0) return [];
    return prisma.siteChunk.findMany({ where: { siteId: { in: siteIds } } });
  }

  async deleteBySiteId(siteId: string): Promise<void> {
    await prisma.siteChunk.deleteMany({ where: { siteId } });
  }
}
