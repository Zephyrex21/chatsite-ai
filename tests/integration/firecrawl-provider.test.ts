import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { FirecrawlProvider } from '@/lib/services/scraping/firecrawl-provider';
import { ScraperError } from '@/lib/services/scraping/types';

const FIRECRAWL_SCRAPE_URL = 'https://api.firecrawl.dev/v2/scrape';
const FIRECRAWL_CRAWL_URL = 'https://api.firecrawl.dev/v2/crawl';

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('FirecrawlProvider', () => {
  it('returns parsed content on a successful scrape', async () => {
    server.use(
      http.post(FIRECRAWL_SCRAPE_URL, async ({ request }) => {
        const body = (await request.json()) as { url: string };
        expect(body.url).toBe('https://example.com');
        expect(request.headers.get('authorization')).toBe('Bearer fc-test-key');

        return HttpResponse.json({
          success: true,
          data: {
            markdown: '# Example Domain\n\nThis domain is for use in examples.',
            metadata: {
              title: 'Example Domain',
              sourceURL: 'https://example.com',
              statusCode: 200,
            },
          },
        });
      }),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    const result = await provider.scrape('https://example.com');

    expect(result.title).toBe('Example Domain');
    expect(result.markdown).toContain('Example Domain');
    expect(result.wordCount).toBeGreaterThan(0);
  });

  it('throws RATE_LIMITED on a 429 response', async () => {
    server.use(http.post(FIRECRAWL_SCRAPE_URL, () => new HttpResponse(null, { status: 429 })));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('throws INSUFFICIENT_CREDITS on a 402 response', async () => {
    server.use(http.post(FIRECRAWL_SCRAPE_URL, () => new HttpResponse(null, { status: 402 })));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'INSUFFICIENT_CREDITS',
    });
  });

  it('throws UPSTREAM_ERROR when success is false', async () => {
    server.use(
      http.post(FIRECRAWL_SCRAPE_URL, () =>
        HttpResponse.json({ success: false, error: 'Could not render page' }, { status: 200 }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      message: 'Could not render page',
    });
  });

  it('throws UPSTREAM_ERROR when markdown is missing from an otherwise-successful response', async () => {
    server.use(
      http.post(FIRECRAWL_SCRAPE_URL, () =>
        HttpResponse.json({ success: true, data: { metadata: { title: 'No content' } } }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
    });
  });

  it('throws UPSTREAM_ERROR on a non-JSON response body', async () => {
    server.use(
      http.post(
        FIRECRAWL_SCRAPE_URL,
        () => new HttpResponse('<html>not json</html>', { status: 200 }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
    });
  });

  it('throws UNREACHABLE when the network request itself fails', async () => {
    server.use(http.post(FIRECRAWL_SCRAPE_URL, () => HttpResponse.error()));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'UNREACHABLE',
    });
  });

  it('throws TIMEOUT when the request exceeds the configured timeout', async () => {
    server.use(
      http.post(FIRECRAWL_SCRAPE_URL, async () => {
        // Delay longer than the provider's configured timeout below.
        await new Promise((resolve) => setTimeout(resolve, 50));
        return HttpResponse.json({ success: true, data: { markdown: 'too late' } });
      }),
    );

    const provider = new FirecrawlProvider('fc-test-key', 10);
    await expect(provider.scrape('https://example.com')).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('throws UPSTREAM_ERROR immediately if no API key is configured', async () => {
    const provider = new FirecrawlProvider('');
    await expect(provider.scrape('https://example.com')).rejects.toBeInstanceOf(ScraperError);
  });
});

describe('FirecrawlProvider.startCrawl', () => {
  it('returns the Firecrawl job id on a successful start', async () => {
    server.use(
      http.post(FIRECRAWL_CRAWL_URL, async ({ request }) => {
        const body = (await request.json()) as { url: string; limit: number };
        expect(body.url).toBe('https://example.com');
        expect(body.limit).toBe(20);
        return HttpResponse.json({
          success: true,
          id: '123-456-789',
          url: 'https://api.firecrawl.dev/v2/crawl/123-456-789',
        });
      }),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    const jobId = await provider.startCrawl('https://example.com', 20);

    expect(jobId).toBe('123-456-789');
  });

  it('throws RATE_LIMITED on a 429 response', async () => {
    server.use(http.post(FIRECRAWL_CRAWL_URL, () => new HttpResponse(null, { status: 429 })));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.startCrawl('https://example.com', 20)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('throws INSUFFICIENT_CREDITS on a 402 response', async () => {
    server.use(http.post(FIRECRAWL_CRAWL_URL, () => new HttpResponse(null, { status: 402 })));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.startCrawl('https://example.com', 20)).rejects.toMatchObject({
      code: 'INSUFFICIENT_CREDITS',
    });
  });

  it('throws UPSTREAM_ERROR when success is false', async () => {
    server.use(
      http.post(FIRECRAWL_CRAWL_URL, () =>
        HttpResponse.json({ success: false, error: 'Could not start crawl' }, { status: 200 }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.startCrawl('https://example.com', 20)).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      message: 'Could not start crawl',
    });
  });

  it('throws UNREACHABLE when the network request itself fails', async () => {
    server.use(http.post(FIRECRAWL_CRAWL_URL, () => HttpResponse.error()));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.startCrawl('https://example.com', 20)).rejects.toMatchObject({
      code: 'UNREACHABLE',
    });
  });

  it('throws UPSTREAM_ERROR immediately if no API key is configured', async () => {
    const provider = new FirecrawlProvider('');
    await expect(provider.startCrawl('https://example.com', 20)).rejects.toBeInstanceOf(
      ScraperError,
    );
  });
});

describe('FirecrawlProvider.getCrawlStatus', () => {
  it('parses an in-progress crawl into pages, status, and counts', async () => {
    server.use(
      http.get(`${FIRECRAWL_CRAWL_URL}/job-1`, () =>
        HttpResponse.json({
          status: 'scraping',
          total: 12,
          completed: 2,
          data: [
            {
              markdown: '# Home\n\nWelcome.',
              metadata: { title: 'Home', sourceURL: 'https://example.com' },
            },
            {
              markdown: '# About\n\nOur story.',
              metadata: { title: 'About', sourceURL: 'https://example.com/about' },
            },
          ],
        }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    const status = await provider.getCrawlStatus('job-1');

    expect(status.status).toBe('scraping');
    expect(status.total).toBe(12);
    expect(status.completed).toBe(2);
    expect(status.pages).toHaveLength(2);
    expect(status.pages[0]).toMatchObject({ url: 'https://example.com', title: 'Home' });
  });

  it('maps a Firecrawl "completed" status through unchanged', async () => {
    server.use(
      http.get(`${FIRECRAWL_CRAWL_URL}/job-2`, () =>
        HttpResponse.json({ status: 'completed', total: 3, completed: 3, data: [] }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    const status = await provider.getCrawlStatus('job-2');

    expect(status.status).toBe('completed');
  });

  it('maps any non-completed, non-failed status to "scraping" (forward-compatible)', async () => {
    server.use(
      http.get(`${FIRECRAWL_CRAWL_URL}/job-3`, () =>
        HttpResponse.json({ status: 'queued', total: 0, completed: 0, data: [] }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    const status = await provider.getCrawlStatus('job-3');

    expect(status.status).toBe('scraping');
  });

  it('skips a data entry with no markdown rather than throwing', async () => {
    server.use(
      http.get(`${FIRECRAWL_CRAWL_URL}/job-4`, () =>
        HttpResponse.json({
          status: 'scraping',
          total: 2,
          completed: 1,
          data: [{ metadata: { title: 'Broken page' } }],
        }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    const status = await provider.getCrawlStatus('job-4');

    expect(status.pages).toEqual([]);
  });

  it('throws RATE_LIMITED on a 429 response', async () => {
    server.use(
      http.get(`${FIRECRAWL_CRAWL_URL}/job-5`, () => new HttpResponse(null, { status: 429 })),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.getCrawlStatus('job-5')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('throws UPSTREAM_ERROR on a non-2xx, non-429 response', async () => {
    server.use(
      http.get(`${FIRECRAWL_CRAWL_URL}/job-6`, () =>
        HttpResponse.json({ error: 'job not found' }, { status: 404 }),
      ),
    );

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.getCrawlStatus('job-6')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      message: 'job not found',
    });
  });

  it('throws UNREACHABLE when the network request itself fails', async () => {
    server.use(http.get(`${FIRECRAWL_CRAWL_URL}/job-7`, () => HttpResponse.error()));

    const provider = new FirecrawlProvider('fc-test-key');
    await expect(provider.getCrawlStatus('job-7')).rejects.toMatchObject({ code: 'UNREACHABLE' });
  });
});
