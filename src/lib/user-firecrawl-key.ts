/**
 * "Bring your own Firecrawl API key" support — the scraping-side sibling
 * of user-gemini-key.ts, same architecture and same reasoning: the key
 * lives ONLY in the browser's localStorage, attached as a request header
 * on API calls that scrape, and read directly off that header
 * server-side (see resolve-request-scraper.ts). It is never written to
 * our database — a key we never persist is a key we can't leak from our
 * own storage.
 */

const STORAGE_KEY = 'chatsite:firecrawl-api-key';
export const USER_FIRECRAWL_KEY_HEADER = 'x-user-firecrawl-key';

export function getUserFirecrawlApiKey(): string | null {
  if (typeof window === 'undefined') return null;
  const value = window.localStorage.getItem(STORAGE_KEY);
  return value && value.trim().length > 0 ? value.trim() : null;
}

export function setUserFirecrawlApiKey(key: string): void {
  window.localStorage.setItem(STORAGE_KEY, key.trim());
}

export function clearUserFirecrawlApiKey(): void {
  window.localStorage.removeItem(STORAGE_KEY);
}

/**
 * Attaches the header only when a key is actually set, so the
 * server-side check (falls back to the server key when the header is
 * absent) works without every call site needing its own conditional.
 * Merges with (doesn't replace) whatever withUserGeminiKeyHeader already
 * added — a single request can legitimately carry both BYOK headers at
 * once (e.g. starting a new session scrapes AND calls Gemini for
 * suggested questions).
 */
export function withUserFirecrawlKeyHeader(
  headers: Record<string, string> = {},
): Record<string, string> {
  const key = getUserFirecrawlApiKey();
  return key ? { ...headers, [USER_FIRECRAWL_KEY_HEADER]: key } : headers;
}
