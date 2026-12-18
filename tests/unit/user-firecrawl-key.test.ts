import { describe, it, expect, afterEach } from 'vitest';
import {
  getUserFirecrawlApiKey,
  setUserFirecrawlApiKey,
  clearUserFirecrawlApiKey,
  withUserFirecrawlKeyHeader,
  USER_FIRECRAWL_KEY_HEADER,
} from '@/lib/user-firecrawl-key';

describe('user-firecrawl-key (BYOK storage helpers)', () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  it('returns null when no key has ever been set', () => {
    expect(getUserFirecrawlApiKey()).toBeNull();
  });

  it('returns the key after it has been set', () => {
    setUserFirecrawlApiKey('fc-test-key');
    expect(getUserFirecrawlApiKey()).toBe('fc-test-key');
  });

  it('trims whitespace when setting a key', () => {
    setUserFirecrawlApiKey('  fc-test-key  ');
    expect(getUserFirecrawlApiKey()).toBe('fc-test-key');
  });

  it('returns null after clearing a previously-set key', () => {
    setUserFirecrawlApiKey('fc-test-key');
    clearUserFirecrawlApiKey();
    expect(getUserFirecrawlApiKey()).toBeNull();
  });

  it('treats a stored empty string the same as no key set', () => {
    window.localStorage.setItem('chatsite:firecrawl-api-key', '   ');
    expect(getUserFirecrawlApiKey()).toBeNull();
  });

  describe('withUserFirecrawlKeyHeader', () => {
    it('does not add the header when no key is set', () => {
      const headers = withUserFirecrawlKeyHeader({ 'Content-Type': 'application/json' });
      expect(headers).toEqual({ 'Content-Type': 'application/json' });
    });

    it('adds the header when a key is set, preserving existing headers', () => {
      setUserFirecrawlApiKey('fc-test-key');
      const headers = withUserFirecrawlKeyHeader({ 'Content-Type': 'application/json' });
      expect(headers).toEqual({
        'Content-Type': 'application/json',
        [USER_FIRECRAWL_KEY_HEADER]: 'fc-test-key',
      });
    });

    it('works with no base headers argument at all', () => {
      setUserFirecrawlApiKey('fc-test-key');
      const headers = withUserFirecrawlKeyHeader();
      expect(headers).toEqual({ [USER_FIRECRAWL_KEY_HEADER]: 'fc-test-key' });
    });

    it('composes with another header helper (e.g. withUserGeminiKeyHeader) without clobbering it', async () => {
      const { withUserGeminiKeyHeader, setUserGeminiApiKey } =
        await import('@/lib/user-gemini-key');
      setUserGeminiApiKey('gemini-test-key');
      setUserFirecrawlApiKey('fc-test-key');

      const headers = withUserFirecrawlKeyHeader(withUserGeminiKeyHeader());
      expect(headers).toEqual({
        [USER_FIRECRAWL_KEY_HEADER]: 'fc-test-key',
        'x-user-gemini-key': 'gemini-test-key',
      });
    });
  });
});
