'use client';

import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';

interface UsageStats {
  totalUsers: number;
  totalScrapedSites: number;
  totalChatSessions: number;
  totalMessages: number;
  sharedSessionCount: number;
}

interface UsageSummary {
  geminiCallsAllTime: number;
  geminiCallsLast24h: number;
  estimatedTokensAllTime: number;
  estimatedTokensLast24h: number;
  firecrawlScrapesAllTime: number;
  firecrawlScrapesLast24h: number;
  cacheHitsAllTime: number;
  cacheHitsLast24h: number;
  cacheHitRateAllTime: number | null;
  cacheHitRateLast24h: number | null;
}

interface AdminStatsResponse extends UsageStats {
  usage: UsageSummary;
}

const STAT_LABELS: Array<{ key: keyof UsageStats; label: string }> = [
  { key: 'totalUsers', label: 'Signed-up users' },
  { key: 'totalScrapedSites', label: 'Sites scraped (cached)' },
  { key: 'totalChatSessions', label: 'Chat sessions' },
  { key: 'totalMessages', label: 'Messages exchanged' },
  { key: 'sharedSessionCount', label: 'Conversations shared' },
];

export default function AdminPage() {
  const [stats, setStats] = useState<AdminStatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/admin/stats')
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Not authorized.');
        return data;
      })
      .then(setStats)
      .catch((err) => setError(err.message));
  }, []);

  return (
    <main className="mx-auto w-full max-w-5xl min-w-0 flex-1 px-4 py-8 sm:px-7 sm:py-10">
      <h1 className="text-3xl font-extrabold tracking-tight text-(--clay-text)">Usage stats</h1>
      <p className="mt-1 text-sm text-(--clay-text-muted)">
        Track conversations, scraping, and AI usage.
      </p>

      {error ? (
        <p role="alert" className="mt-8 text-(--clay-danger)">
          {error}
        </p>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {STAT_LABELS.map(({ key, label }) => (
              <Card key={key} variant="raised" className="flex flex-col gap-1">
                <span className="text-sm text-(--clay-text-muted)">{label}</span>
                {stats ? (
                  <span className="font-display text-3xl font-semibold text-(--clay-text)">
                    {stats[key].toLocaleString()}
                  </span>
                ) : (
                  <Skeleton className="h-9 w-20" />
                )}
              </Card>
            ))}
          </div>

          <h2 className="font-display mt-10 text-lg font-semibold text-(--clay-text)">
            Usage &amp; cost (last 24h)
          </h2>
          <p className="mt-1 text-sm text-(--clay-text-muted)">
            Token counts are a character-count estimate, not Gemini&apos;s own reported usage — and
            this only covers the main chat-ask and direct-scrape paths, not crawl pages, widget
            asks, or extraction. Treat these as a floor, not an exact bill.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Gemini calls</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.geminiCallsLast24h.toLocaleString()}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Est. tokens used</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.estimatedTokensLast24h.toLocaleString()}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Firecrawl scrapes</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.firecrawlScrapesLast24h.toLocaleString()}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Cache hit rate</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.cacheHitRateLast24h === null
                    ? '—'
                    : `${stats.usage.cacheHitRateLast24h}%`}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
          </div>

          <h2 className="font-display mt-10 text-lg font-semibold text-(--clay-text)">All-time</h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Gemini calls</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.geminiCallsAllTime.toLocaleString()}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Est. tokens used</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.estimatedTokensAllTime.toLocaleString()}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Firecrawl scrapes</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.firecrawlScrapesAllTime.toLocaleString()}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
            <Card variant="raised" className="flex flex-col gap-1">
              <span className="text-sm text-(--clay-text-muted)">Cache hit rate</span>
              {stats ? (
                <span className="font-display text-3xl font-semibold text-(--clay-text)">
                  {stats.usage.cacheHitRateAllTime === null
                    ? '—'
                    : `${stats.usage.cacheHitRateAllTime}%`}
                </span>
              ) : (
                <Skeleton className="h-9 w-20" />
              )}
            </Card>
          </div>
        </>
      )}
    </main>
  );
}
