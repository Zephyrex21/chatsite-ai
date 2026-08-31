import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

/**
 * Stricter limit for the expensive endpoints (scraping costs a Firecrawl
 * credit, chat costs a Gemini call) — these are the ones a viral share or
 * a scripted abuser would hammer first.
 */
export const expensiveRateLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(10, '1 m'),
  analytics: true,
  prefix: 'chatsite:ratelimit:expensive',
});

/** Looser limit for cheap, read-only endpoints like listing sessions. */
export const apiRateLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, '1 m'),
  analytics: true,
  prefix: 'chatsite:ratelimit:api',
});

/**
 * Polling a crawl job's status sits between the two limits above: most
 * polls are effectively a cheap read (a Firecrawl status check plus a
 * batch of no-op upserts for pages already indexed), but the poll that
 * catches a newly-completed page triggers a real scrape-cache write and
 * an embedding call for that page. apiRateLimit's 60/min would be too
 * generous for something with occasional real cost; expensiveRateLimit's
 * 10/min is too tight for a client polling every few seconds while a
 * multi-minute crawl runs. This sits in between deliberately.
 */
export const crawlPollRateLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(30, '1 m'),
  analytics: true,
  prefix: 'chatsite:ratelimit:crawl-poll',
});
