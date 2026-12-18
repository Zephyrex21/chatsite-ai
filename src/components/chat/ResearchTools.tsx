'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Globe2, Plus, Search, Table2, GitCompare } from 'lucide-react';
import { withUserGeminiKeyHeader } from '@/lib/user-gemini-key';
import { withUserFirecrawlKeyHeader } from '@/lib/user-firecrawl-key';
import { EXTRACTION_PRESETS } from '@/lib/ai/extraction-presets';
interface CrawlProgressState {
  pagesFound: number;
  pagesScraped: number;
  pagesLimit: number;
}

interface ExtractionColumnState {
  key: string;
  label: string;
}

interface ExtractionResultState {
  presetId: string;
  presetLabel: string;
  columns: ExtractionColumnState[];
  rows: Record<string, string>[];
}

// Mirrors CrawlService.MAX_CRAWL_PAGES (src/lib/services/crawl/crawl.service.ts)
// — kept as a plain display constant here rather than importing the
// server-side service into the client bundle just for one number.
const CRAWL_PAGES_DISPLAY_CAP = 20;

const CRAWL_POLL_INTERVAL_MS = 4000;

/** Quotes a CSV field only when it actually needs it (contains a comma, quote, or newline) — matches how spreadsheet apps write CSV, so the exported file opens cleanly rather than every cell being needlessly quoted. */
function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

interface Page {
  url: string;
  title: string | null;
}
export default function ResearchTools({
  sessionId,
  session,
  add,
  setAskError,
}: {
  sessionId: string;
  session: { additionalSources: Page[] };
  add: (pages: Page[]) => void;
  setAskError: (error: string | null) => void;
}) {
  const [isAddingSources, setIsAddingSources] = useState(false);
  const [crawlStatus, setCrawlStatus] = useState<
    'idle' | 'confirm' | 'starting' | 'scraping' | 'completed' | 'failed'
  >('idle');
  const [crawlJobId, setCrawlJobId] = useState<string | null>(null);
  const [crawlProgress, setCrawlProgress] = useState<CrawlProgressState | null>(null);
  const [extractStatus, setExtractStatus] = useState<
    'idle' | 'choosing' | 'loading' | 'done' | 'error'
  >('idle');
  const [extractResult, setExtractResult] = useState<ExtractionResultState | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [compareStatus, setCompareStatus] = useState<'idle' | 'entering' | 'loading'>('idle');
  const [compareUrl, setCompareUrl] = useState('');
  async function handleAddRelatedPages() {
    setIsAddingSources(true);
    setAskError(null);
    try {
      const response = await fetch(`/api/chat/session/${sessionId}/sources`, {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(withUserGeminiKeyHeader()),
      });
      const data = await response.json();
      if (!response.ok) {
        setAskError(data.error ?? 'Could not find related pages.');
        return;
      }
      if (data.added.length === 0) {
        setAskError("Couldn't find any other pages on this site to add.");
        return;
      }
      add(data.added);
    } catch {
      setAskError('Could not reach the server. Check your connection.');
    } finally {
      setIsAddingSources(false);
    }
  }

  /**
   * "Compare mode" — links a caller-chosen URL (any domain, unlike "Add
   * related pages"' same-domain discovery) to this session, so
   * subsequent questions retrieve across both pages. Reuses the exact
   * same /sources endpoint as related-pages/crawl, just with an
   * explicit `url` in the body instead of an empty request.
   */
  async function handleAddCompareUrl(event: FormEvent) {
    event.preventDefault();
    const url = compareUrl.trim();
    if (!url) return;

    setCompareStatus('loading');
    setAskError(null);
    try {
      const response = await fetch(`/api/chat/session/${sessionId}/sources`, {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(
          withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
        ),
        body: JSON.stringify({ url }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAskError(data.error ?? 'Could not add that page.');
        setCompareStatus('entering');
        return;
      }
      add(data.added);
      setCompareUrl('');
      setCompareStatus('idle');
    } catch {
      setAskError('Could not reach the server. Check your connection.');
      setCompareStatus('entering');
    }
  }

  // Polls a running crawl job every few seconds. Guarded so it never
  // polls once the job has reached a terminal state — the effect's own
  // dependency on crawlStatus re-runs it on every status change, and the
  // early return below simply declines to schedule a new interval once
  // that change is 'completed' or 'failed', which is what actually stops
  // the polling (rather than any explicit "stop" call).
  useEffect(() => {
    if (!crawlJobId || crawlStatus === 'completed' || crawlStatus === 'failed') return;

    let cancelled = false;

    async function poll() {
      try {
        const response = await fetch(`/api/crawl/${crawlJobId}`, {
          headers: withUserFirecrawlKeyHeader(withUserGeminiKeyHeader()),
        });
        const data = await response.json();
        if (cancelled || !response.ok) return;

        setCrawlProgress({
          pagesFound: data.pagesFound,
          pagesScraped: data.pagesScraped,
          pagesLimit: data.pagesLimit,
        });
        if (data.addedSources?.length > 0) {
          add(data.addedSources);
        }
        if (data.status === 'completed' || data.status === 'failed') {
          setCrawlStatus(data.status);
        } else {
          setCrawlStatus('scraping');
        }
      } catch {
        // A single missed poll isn't worth surfacing — the next interval
        // tries again automatically.
      }
    }

    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      await poll();
      if (!cancelled) timer = setTimeout(refresh, CRAWL_POLL_INTERVAL_MS);
    }
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [crawlJobId, crawlStatus, add]);

  async function handleStartCrawl() {
    setCrawlStatus('starting');
    setAskError(null);
    try {
      const response = await fetch('/api/crawl', {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(
          withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
        ),
        body: JSON.stringify({ sessionId }),
      });
      const data = await response.json();
      if (!response.ok) {
        setAskError(data.error ?? 'Could not start the crawl.');
        setCrawlStatus('idle');
        return;
      }
      setCrawlProgress({ pagesFound: 0, pagesScraped: 0, pagesLimit: data.pagesLimit });
      setCrawlJobId(data.jobId);
      setCrawlStatus(data.status === 'completed' ? 'completed' : 'scraping');
    } catch {
      setAskError('Could not reach the server. Check your connection.');
      setCrawlStatus('idle');
    }
  }

  async function handleExtract(presetId: string) {
    setExtractStatus('loading');
    try {
      const response = await fetch('/api/extract', {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(
          withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
        ),
        body: JSON.stringify({ sessionId, presetId }),
      });
      const data = await response.json();
      if (!response.ok) {
        setExtractError(data.error ?? 'Could not extract data from this page.');
        setExtractStatus('error');
        return;
      }
      setExtractResult(data);
      setExtractStatus('done');
    } catch {
      setExtractError('Could not reach the server. Check your connection.');
      setExtractStatus('error');
    }
  }

  function handleDownloadExtractJson() {
    if (!extractResult) return;
    const blob = new Blob([JSON.stringify(extractResult.rows, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chatsite-${extractResult.presetId}-${sessionId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function handleDownloadExtractCsv() {
    if (!extractResult) return;
    const header = extractResult.columns.map((col) => csvEscape(col.label)).join(',');
    const lines = extractResult.rows.map((row) =>
      extractResult.columns.map((col) => csvEscape(row[col.key] ?? '')).join(','),
    );
    const blob = new Blob([[header, ...lines].join('\r\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chatsite-${extractResult.presetId}-${sessionId}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="chat-tools">
      {/* Whole-site chat: shows how many extra pages are grounding
                this conversation, and a way to pull in more. */}
      <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-(--clay-text-muted)">
        <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
        {session.additionalSources.length > 0 ? (
          <span>
            Also grounded in {session.additionalSources.length} more linked page
            {session.additionalSources.length === 1 ? '' : 's'}
          </span>
        ) : (
          <span>Grounded in this one page</span>
        )}
        <button
          type="button"
          onClick={handleAddRelatedPages}
          disabled={isAddingSources}
          className="ml-1 inline-flex items-center gap-1 font-medium text-(--ui-link) hover:underline disabled:opacity-60"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          {isAddingSources ? 'Looking…' : 'Add related pages'}
        </button>
      </div>

      {/* Compare mode: link an arbitrary, caller-chosen URL (any
                domain — unlike "Add related pages" above, which only
                discovers same-domain links) so questions can span both. */}
      {compareStatus === 'idle' ? (
        <div className="px-1">
          <button
            type="button"
            onClick={() => setCompareStatus('entering')}
            className="inline-flex items-center gap-1 text-xs font-medium text-(--ui-link) hover:underline"
          >
            <GitCompare className="h-3 w-3" aria-hidden="true" />
            Compare with another page
          </button>
        </div>
      ) : (
        <form
          onSubmit={handleAddCompareUrl}
          className="flex flex-wrap items-center gap-2 rounded-(--clay-radius-md) bg-black/5 px-3 py-2 text-xs dark:bg-white/5"
        >
          <input
            type="url"
            value={compareUrl}
            onChange={(event) => setCompareUrl(event.target.value)}
            placeholder="https://a-competitor.com/pricing"
            required
            disabled={compareStatus === 'loading'}
            className="min-w-0 flex-1 rounded-(--clay-radius-sm) bg-(--clay-surface) px-2 py-1 text-(--clay-text) shadow-[var(--clay-shadow-in)] focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={compareStatus === 'loading'}
            className="font-semibold text-(--ui-link) hover:underline disabled:opacity-60"
          >
            {compareStatus === 'loading' ? 'Adding…' : 'Add'}
          </button>
          <button
            type="button"
            onClick={() => {
              setCompareStatus('idle');
              setCompareUrl('');
            }}
            disabled={compareStatus === 'loading'}
            className="text-(--clay-text-muted) hover:underline disabled:opacity-60"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Full-site crawl: a slower, deeper alternative to "Add
                related pages" above — an async Firecrawl job covering up
                to CRAWL_PAGES_DISPLAY_CAP pages instead of a handful. */}
      {crawlStatus === 'idle' ? (
        <div className="px-1">
          <button
            type="button"
            onClick={() => setCrawlStatus('confirm')}
            className="inline-flex items-center gap-1 text-xs font-medium text-(--ui-link) hover:underline"
          >
            <Search className="h-3 w-3" aria-hidden="true" />
            Crawl entire site
          </button>
        </div>
      ) : crawlStatus === 'confirm' ? (
        <div className="flex flex-wrap items-center gap-3 rounded-(--clay-radius-md) bg-black/5 px-3 py-2 text-xs text-(--clay-text-muted) dark:bg-white/5">
          <span>
            This may use up to {CRAWL_PAGES_DISPLAY_CAP} Firecrawl credits and take a minute or two.
          </span>
          <button
            type="button"
            onClick={handleStartCrawl}
            className="font-semibold text-(--ui-link) hover:underline"
          >
            Start crawl
          </button>
          <button type="button" onClick={() => setCrawlStatus('idle')} className="hover:underline">
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-(--clay-text-muted)">
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {crawlStatus === 'starting' || !crawlProgress
              ? 'Starting crawl…'
              : crawlStatus === 'scraping'
                ? `Crawling site… ${crawlProgress.pagesScraped}/${Math.max(crawlProgress.pagesFound, crawlProgress.pagesScraped, 1)} pages`
                : crawlStatus === 'completed'
                  ? `Crawl complete — ${crawlProgress.pagesScraped} page${crawlProgress.pagesScraped === 1 ? '' : 's'} scraped`
                  : 'The crawl did not finish. Try again later.'}
          </span>
          {crawlStatus === 'scraping' && crawlProgress ? (
            <span
              className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"
              role="img"
              aria-label="Crawl progress"
            >
              <span
                className="block h-full rounded-full bg-(--clay-primary) transition-[width]"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (crawlProgress.pagesScraped /
                        Math.max(crawlProgress.pagesFound, crawlProgress.pagesLimit, 1)) *
                        100,
                    ),
                  )}%`,
                }}
              />
            </span>
          ) : null}
        </div>
      )}

      {/* Structured extraction: pulls a table (pricing, products,
                or contact info) out of the primary page instead of a
                chat answer — Phase 13's "Extract as data". */}
      {extractStatus === 'idle' ? (
        <div className="px-1">
          <button
            type="button"
            onClick={() => setExtractStatus('choosing')}
            className="inline-flex items-center gap-1 text-xs font-medium text-(--ui-link) hover:underline"
          >
            <Table2 className="h-3 w-3" aria-hidden="true" />
            Extract as data
          </button>
        </div>
      ) : extractStatus === 'choosing' ? (
        <div className="flex flex-wrap items-center gap-2 rounded-(--clay-radius-md) bg-black/5 px-3 py-2 text-xs dark:bg-white/5">
          <span className="text-(--clay-text-muted)">What should I pull out?</span>
          {EXTRACTION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleExtract(preset.id)}
              title={preset.description}
              className="rounded-full bg-(--clay-surface) px-2.5 py-1 font-medium text-(--ui-link) shadow-[var(--clay-shadow-out)] transition-colors hover:bg-(--clay-primary) hover:text-white"
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setExtractStatus('idle')}
            className="text-(--clay-text-muted) hover:underline"
          >
            Cancel
          </button>
        </div>
      ) : extractStatus === 'loading' ? (
        <div className="px-1 text-xs text-(--clay-text-muted)">Extracting from the page…</div>
      ) : extractStatus === 'error' ? (
        <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-(--clay-danger)">
          <span>{extractError}</span>
          <button
            type="button"
            onClick={() => setExtractStatus('idle')}
            className="hover:underline"
          >
            Dismiss
          </button>
        </div>
      ) : extractResult ? (
        <div className="overflow-hidden rounded-(--clay-radius-md) bg-(--clay-surface) shadow-[var(--clay-shadow-out)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-3 py-2 dark:border-white/10">
            <span className="text-xs font-semibold text-(--clay-text)">
              {extractResult.presetLabel} — {extractResult.rows.length} row
              {extractResult.rows.length === 1 ? '' : 's'}
            </span>
            <div className="flex items-center gap-3 text-xs">
              {extractResult.rows.length > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={handleDownloadExtractCsv}
                    className="font-medium text-(--ui-link) hover:underline"
                  >
                    Download CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadExtractJson}
                    className="font-medium text-(--ui-link) hover:underline"
                  >
                    Download JSON
                  </button>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => setExtractStatus('idle')}
                className="text-(--clay-text-muted) hover:underline"
              >
                Close
              </button>
            </div>
          </div>
          {extractResult.rows.length === 0 ? (
            <p className="px-3 py-4 text-xs text-(--clay-text-muted)">
              Nothing matching this category was found on the page.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-black/5 text-(--clay-text-muted) dark:border-white/10">
                    {extractResult.columns.map((col) => (
                      <th key={col.key} className="px-3 py-2 font-medium">
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {extractResult.rows.map((row, i) => (
                    <tr
                      key={i}
                      className="border-b border-black/5 last:border-0 dark:border-white/10"
                    >
                      {extractResult.columns.map((col) => (
                        <td key={col.key} className="px-3 py-2 align-top text-(--clay-text)">
                          {row[col.key] ?? ''}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
