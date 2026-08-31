import {
  ScraperError,
  type CrawlPageResult,
  type CrawlStatus,
  type ScrapedContent,
  type ScraperProvider,
} from './types';

const FIRECRAWL_SCRAPE_URL = 'https://api.firecrawl.dev/v2/scrape';
const FIRECRAWL_MAP_URL = 'https://api.firecrawl.dev/v2/map';
const FIRECRAWL_CRAWL_URL = 'https://api.firecrawl.dev/v2/crawl';
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Shape of a successful Firecrawl /v2/map response — same defensive-typing
 * approach as FirecrawlScrapeResponse below (Firecrawl doesn't publish a
 * formal OpenAPI type, so every field here is treated as possibly absent
 * rather than assumed guaranteed).
 */
interface FirecrawlMapResponse {
  success: boolean;
  links?: Array<{ url: string; title?: string | null }>;
  error?: string;
}

/**
 * Shape of a successful Firecrawl `POST /v2/crawl` response — starts the
 * async job and returns its id, per Firecrawl's docs (confirmed against
 * the current examples in firecrawl/firecrawl's README, since this
 * project already treats every Firecrawl response shape as
 * undocumented-OpenAPI-defensive, same as the map/scrape responses above).
 */
interface FirecrawlCrawlStartResponse {
  success: boolean;
  id?: string;
  error?: string;
}

/**
 * Shape of a successful Firecrawl `GET /v2/crawl/{id}` response. `data`
 * entries share the same `{ markdown, metadata }` shape as a `/v2/scrape`
 * response's `data` field.
 */
interface FirecrawlCrawlStatusResponse {
  status?: string;
  total?: number;
  completed?: number;
  data?: Array<{
    markdown?: string;
    metadata?: { title?: string | null; sourceURL?: string; url?: string };
  }>;
  error?: string;
}

/**
 * Shape of a successful Firecrawl /v2/scrape response. Firecrawl doesn't
 * publish a formal OpenAPI type for this, so this is intentionally
 * defensive (optional fields, fallbacks) rather than assuming every field
 * is always present.
 */
interface FirecrawlScrapeResponse {
  success: boolean;
  data?: {
    markdown?: string;
    metadata?: {
      title?: string | null;
      sourceURL?: string;
      url?: string;
      statusCode?: number;
    };
  };
  error?: string;
}

export class FirecrawlProvider implements ScraperProvider {
  constructor(
    private readonly apiKey: string,
    private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ) {}

  async scrape(url: string): Promise<ScrapedContent> {
    if (!this.apiKey) {
      throw new ScraperError(
        'UPSTREAM_ERROR',
        'FIRECRAWL_API_KEY is not configured on the server.',
      );
    }

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(FIRECRAWL_SCRAPE_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          url,
          formats: ['markdown'],
          onlyMainContent: true,
          timeout: this.timeoutMs,
        }),
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ScraperError(
          'TIMEOUT',
          `Scrape request timed out after ${this.timeoutMs}ms.`,
          err,
        );
      }
      throw new ScraperError('UNREACHABLE', 'Could not reach the Firecrawl API.', err);
    } finally {
      clearTimeout(timeoutHandle);
    }

    if (response.status === 429) {
      throw new ScraperError(
        'RATE_LIMITED',
        'Firecrawl rate limit exceeded. Try again in a moment.',
      );
    }
    if (response.status === 402) {
      throw new ScraperError(
        'INSUFFICIENT_CREDITS',
        'The Firecrawl account is out of credits for this billing period.',
      );
    }

    let body: FirecrawlScrapeResponse;
    try {
      body = (await response.json()) as FirecrawlScrapeResponse;
    } catch (err) {
      throw new ScraperError('UPSTREAM_ERROR', 'Firecrawl returned a non-JSON response.', err);
    }

    if (!response.ok || !body.success || !body.data?.markdown) {
      throw new ScraperError(
        'UPSTREAM_ERROR',
        body.error ?? `Firecrawl request failed with status ${response.status}.`,
      );
    }

    const markdown = body.data.markdown;

    return {
      url: body.data.metadata?.sourceURL ?? body.data.metadata?.url ?? url,
      title: body.data.metadata?.title ?? null,
      markdown,
      wordCount: countWords(markdown),
    };
  }

  /**
   * Discovers same-domain links from a page via Firecrawl's /v2/map
   * endpoint — a fast, synchronous link-listing call, deliberately not
   * Firecrawl's /v2/crawl endpoint, which is an async job (submit, then
   * poll for completion) that would add real complexity (webhooks or a
   * polling loop) for a feature that only needs "here are some related
   * pages", not a guaranteed-complete crawl of the entire site.
   *
   * Returns [] on any failure — link discovery for "whole-site chat" is
   * an enhancement on top of an already-working single-page chat, never
   * something that should surface as an error to someone who just wanted
   * to add a couple more pages to their conversation.
   */
  async discoverLinks(url: string, limit: number): Promise<string[]> {
    if (!this.apiKey) return [];

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(FIRECRAWL_MAP_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url, limit, includeSubdomains: false }),
        signal: controller.signal,
      });

      if (!response.ok) return [];

      const body = (await response.json()) as FirecrawlMapResponse;
      if (!body.success || !body.links) return [];

      return body.links.map((link) => link.url).filter((linkUrl) => linkUrl !== url);
    } catch {
      return [];
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  /**
   * Starts an async `/v2/crawl` job — the "chat with the whole site"
   * feature deferred in Phase 6 (see docs/adr-0001-tech-stack.md), now
   * built as its own contained feature rather than bolted onto
   * discoverLinks' synchronous /v2/map call. Requests markdown-only
   * results with boilerplate stripped, matching scrape()'s own options
   * so a crawled page and a directly-scraped page produce identically
   * shaped content.
   */
  async startCrawl(url: string, limit: number): Promise<string> {
    if (!this.apiKey) {
      throw new ScraperError(
        'UPSTREAM_ERROR',
        'FIRECRAWL_API_KEY is not configured on the server.',
      );
    }

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(FIRECRAWL_CRAWL_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          url,
          limit,
          scrapeOptions: { formats: ['markdown'], onlyMainContent: true },
        }),
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ScraperError(
          'TIMEOUT',
          `Crawl start request timed out after ${this.timeoutMs}ms.`,
          err,
        );
      }
      throw new ScraperError('UNREACHABLE', 'Could not reach the Firecrawl API.', err);
    } finally {
      clearTimeout(timeoutHandle);
    }

    if (response.status === 429) {
      throw new ScraperError(
        'RATE_LIMITED',
        'Firecrawl rate limit exceeded. Try again in a moment.',
      );
    }
    if (response.status === 402) {
      throw new ScraperError(
        'INSUFFICIENT_CREDITS',
        'The Firecrawl account is out of credits for this billing period.',
      );
    }

    let body: FirecrawlCrawlStartResponse;
    try {
      body = (await response.json()) as FirecrawlCrawlStartResponse;
    } catch (err) {
      throw new ScraperError('UPSTREAM_ERROR', 'Firecrawl returned a non-JSON response.', err);
    }

    if (!response.ok || !body.success || !body.id) {
      throw new ScraperError(
        'UPSTREAM_ERROR',
        body.error ?? `Firecrawl crawl request failed with status ${response.status}.`,
      );
    }

    return body.id;
  }

  /**
   * Polls a crawl job started via startCrawl(). Firecrawl's `data` array
   * is cumulative (every page completed so far, not just new-since-
   * last-poll), which is exactly what CrawlService.syncCrawlProgress
   * wants — it re-ingests the full list each time and relies on
   * ScrapingService/RetrievalService's existing per-URL idempotency to
   * make that cheap on repeat pages.
   */
  async getCrawlStatus(jobId: string): Promise<CrawlStatus> {
    if (!this.apiKey) {
      throw new ScraperError(
        'UPSTREAM_ERROR',
        'FIRECRAWL_API_KEY is not configured on the server.',
      );
    }

    const controller = new AbortController();
    const timeoutHandle = setTimeout(() => controller.abort(), this.timeoutMs);

    let response: Response;
    try {
      response = await fetch(`${FIRECRAWL_CRAWL_URL}/${jobId}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ScraperError(
          'TIMEOUT',
          `Crawl status request timed out after ${this.timeoutMs}ms.`,
          err,
        );
      }
      throw new ScraperError('UNREACHABLE', 'Could not reach the Firecrawl API.', err);
    } finally {
      clearTimeout(timeoutHandle);
    }

    if (response.status === 429) {
      throw new ScraperError(
        'RATE_LIMITED',
        'Firecrawl rate limit exceeded. Try again in a moment.',
      );
    }

    let body: FirecrawlCrawlStatusResponse;
    try {
      body = (await response.json()) as FirecrawlCrawlStatusResponse;
    } catch (err) {
      throw new ScraperError('UPSTREAM_ERROR', 'Firecrawl returned a non-JSON response.', err);
    }

    if (!response.ok) {
      throw new ScraperError(
        'UPSTREAM_ERROR',
        body.error ?? `Firecrawl crawl status request failed with status ${response.status}.`,
      );
    }

    // Firecrawl reports several in-progress-sounding states ("scraping",
    // possibly others as it evolves) — anything that isn't a definite
    // "completed" is treated as still running rather than enumerated
    // exhaustively, so a status name this code doesn't recognize yet
    // fails toward "keep polling" instead of toward "give up".
    const status: CrawlStatus['status'] =
      body.status === 'completed' ? 'completed' : body.status === 'failed' ? 'failed' : 'scraping';

    const pages: CrawlPageResult[] = [];
    for (const page of body.data ?? []) {
      if (!page.markdown) continue;
      pages.push({
        url: page.metadata?.sourceURL ?? page.metadata?.url ?? jobId,
        title: page.metadata?.title ?? null,
        markdown: page.markdown,
        wordCount: countWords(page.markdown),
      });
    }

    return {
      status,
      total: body.total ?? 0,
      completed: body.completed ?? 0,
      pages,
    };
  }
}

function countWords(markdown: string): number {
  const trimmed = markdown.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}
