import { describe, it, expect } from 'vitest';
import { resolveRequestScraperProvider } from '@/lib/services/scraping/resolve-request-scraper';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { USER_FIRECRAWL_KEY_HEADER } from '@/lib/user-firecrawl-key';
import type { ScraperProvider } from '@/lib/services/scraping/types';

describe('resolveRequestScraperProvider', () => {
  const defaultProvider: ScraperProvider = new FirecrawlProvider('server-default-key');

  it('returns the default provider when no user key header is present', () => {
    const request = new Request('https://example.com', { headers: {} });
    expect(resolveRequestScraperProvider(request, defaultProvider)).toBe(defaultProvider);
  });

  it('returns a new provider (not the default) when a user key header is present', () => {
    const request = new Request('https://example.com', {
      headers: { [USER_FIRECRAWL_KEY_HEADER]: 'user-provided-key' },
    });
    const result = resolveRequestScraperProvider(request, defaultProvider);
    expect(result).not.toBe(defaultProvider);
    expect(result).toBeInstanceOf(FirecrawlProvider);
  });

  it('treats a header present but empty/whitespace-only as absent, falling back to the default', () => {
    const request = new Request('https://example.com', {
      headers: { [USER_FIRECRAWL_KEY_HEADER]: '   ' },
    });
    expect(resolveRequestScraperProvider(request, defaultProvider)).toBe(defaultProvider);
  });

  it('trims whitespace around the user-provided key', () => {
    const request = new Request('https://example.com', {
      headers: { [USER_FIRECRAWL_KEY_HEADER]: '  user-key-with-padding  ' },
    });
    const result = resolveRequestScraperProvider(request, defaultProvider);
    expect(result).not.toBe(defaultProvider);
  });
});
