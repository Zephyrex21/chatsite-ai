import { readKey, storeKey } from './key-storage';
const STORAGE_KEY = 'chatsite:gemini-api-key';
export const USER_GEMINI_KEY_HEADER = 'x-user-gemini-key';

export function getUserGeminiApiKey(): string | null {
  return readKey(STORAGE_KEY);
}

export function setUserGeminiApiKey(key: string, remember = false): void {
  storeKey(STORAGE_KEY, key, remember);
}

export function clearUserGeminiApiKey(): void {
  storeKey(STORAGE_KEY, '');
}

/**
 * Attaches the header only when a key is actually set, so the server-side
 * check (falls back to the server key when the header is absent) works
 * without every call site needing its own conditional.
 */
export function withUserGeminiKeyHeader(
  headers: Record<string, string> = {},
): Record<string, string> {
  const key = getUserGeminiApiKey();
  return key ? { ...headers, [USER_GEMINI_KEY_HEADER]: key } : headers;
}
