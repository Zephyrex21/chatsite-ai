import { FirecrawlProvider } from './firecrawl-provider';
import { USER_FIRECRAWL_KEY_HEADER } from '@/lib/user-firecrawl-key';
import type { ScraperProvider } from './types';

/**
 * "Bring your own Firecrawl API key" — server side of the pair with
 * `src/lib/user-firecrawl-key.ts`, mirroring
 * `resolve-request-ai-client.ts`'s Gemini equivalent exactly. If the
 * request carries the user's own key (never persisted anywhere; read
 * straight off the header and discarded once this request finishes), a
 * fresh FirecrawlProvider is constructed with it for this request only.
 * Otherwise falls back to the shared server provider.
 *
 * Deliberately NOT wired into /api/v1 (the developer API) or the
 * recheck-sites cron — see those routes' own doc comments for why: an
 * API caller is explicitly using ChatSite's own pipeline/credentials,
 * and a background cron job has no per-request browser to read a header
 * from at all.
 */
export function resolveRequestScraperProvider(
  request: Request,
  defaultProvider: ScraperProvider,
): ScraperProvider {
  const userKey = request.headers.get(USER_FIRECRAWL_KEY_HEADER)?.trim();
  return userKey ? new FirecrawlProvider(userKey) : defaultProvider;
}
