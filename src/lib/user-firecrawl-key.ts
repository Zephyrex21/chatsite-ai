import { readKey, storeKey } from './key-storage';
const STORAGE_KEY = 'chatsite:firecrawl-api-key';
export const USER_FIRECRAWL_KEY_HEADER = 'x-user-firecrawl-key';

export function getUserFirecrawlApiKey(): string | null {
  return readKey(STORAGE_KEY);
}

export function setUserFirecrawlApiKey(key: string, remember = false): void {
  storeKey(STORAGE_KEY, key, remember);
}

export function clearUserFirecrawlApiKey(): void {
  storeKey(STORAGE_KEY, '');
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
