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

/**
 * The public widget ask endpoint (/api/widget/[publicKey]/ask) is the
 * only route in this app reachable by a fully anonymous visitor with no
 * account of their own — every other route is either signed-in-gated or
 * at least identifiable by session ownership. Keyed by publicKey+IP
 * (not just IP) so one visitor hammering one embed doesn't affect the
 * rate limit budget of a different visitor on a different site owner's
 * widget, and set noticeably tighter than expensiveRateLimit since
 * there's no login wall discouraging casual abuse here at all.
 */
export const widgetRateLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(6, '1 m'),
  analytics: true,
  prefix: 'chatsite:ratelimit:widget',
});

/**
 * The public developer API (/api/v1/*) is keyed by API key id, not IP —
 * unlike the widget endpoint, a caller here is an identified,
 * accountable developer (revoking their key stops them completely), not
 * an anonymous visitor, so a per-IP limit would be both the wrong
 * identity to key on (a server-side integration might call from a
 * shared/rotating IP) and unnecessarily strict for a legitimate
 * integration making steady traffic. Still capped well below
 * expensiveRateLimit's 10/min-per-IP-or-user web ceiling, since each
 * call here is the same real Firecrawl/Gemini cost.
 */
export const apiKeyRateLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(20, '1 m'),
  analytics: true,
  prefix: 'chatsite:ratelimit:api-key',
});
