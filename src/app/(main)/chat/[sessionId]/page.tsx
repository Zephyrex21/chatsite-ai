'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Share2, Download, Check, Globe2, Plus, Search } from 'lucide-react';
import { SitePreviewCard } from '@/components/chat/SitePreviewCard';
import { ChatBubble } from '@/components/chat/ChatBubble';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { SuggestedQuestions } from '@/components/chat/SuggestedQuestions';
import type { CitationSource } from '@/components/chat/CitationBadge';
import { CitationPanelProvider } from '@/components/chat/CitationPanel';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { withUserGeminiKeyHeader } from '@/lib/user-gemini-key';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: CitationSource[];
}

interface AdditionalSource {
  url: string;
  title: string | null;
}

interface SessionData {
  sessionId: string;
  site: { url: string; title: string | null };
  messages: Message[];
  suggestedQuestions: string[];
  additionalSources: AdditionalSource[];
}

interface CrawlProgressState {
  pagesFound: number;
  pagesScraped: number;
  pagesLimit: number;
}

// Mirrors CrawlService.MAX_CRAWL_PAGES (src/lib/services/crawl/crawl.service.ts)
// — kept as a plain display constant here rather than importing the
// server-side service into the client bundle just for one number.
const CRAWL_PAGES_DISPLAY_CAP = 20;

const CRAWL_POLL_INTERVAL_MS = 4000;

/**
 * Splits a raw streamed buffer into display content and (if present)
 * trailing citation metadata. The server appends citation sources as a
 * single NUL-prefixed JSON blob after all real answer text (see
 * ChatService.ask()'s final `yield`) — NUL can't appear in genuine answer
 * text, so "everything before the first NUL is the answer, everything
 * after is JSON" is a safe split with no risk of misreading real content.
 *
 * The JSON may arrive incomplete mid-stream (split across network
 * chunks) — that's expected and handled by simply not attaching sources
 * yet rather than throwing; the next chunk (or the final one) completes
 * it.
 */
function splitStreamedContent(raw: string): { content: string; sources?: CitationSource[] } {
  const nulIndex = raw.indexOf('\u0000');
  if (nulIndex === -1) return { content: raw };

  const content = raw.slice(0, nulIndex);
  const trailer = raw.slice(nulIndex + 1);
  try {
    const parsed = JSON.parse(trailer) as { sources?: CitationSource[] };
    return { content, sources: parsed.sources };
  } catch {
    // Trailer JSON not complete yet — show the clean text, no sources yet.
    return { content };
  }
}

export default function ChatPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId;
  const router = useRouter();
  const searchParams = useSearchParams();
  const autoAskedRef = useRef(false);

  const [session, setSession] = useState<SessionData | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [isAddingSources, setIsAddingSources] = useState(false);
  const [crawlStatus, setCrawlStatus] = useState<
    'idle' | 'confirm' | 'starting' | 'scraping' | 'completed' | 'failed'
  >('idle');
  const [crawlJobId, setCrawlJobId] = useState<string | null>(null);
  const [crawlProgress, setCrawlProgress] = useState<CrawlProgressState | null>(null);
  const scrollAnchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadSession() {
      try {
        const response = await fetch(`/api/chat/session/${sessionId}`);
        const data = await response.json();
        if (!response.ok) {
          if (!cancelled) setLoadError(data.error ?? 'Could not load this conversation.');
          return;
        }
        if (!cancelled) {
          setSession(data);
          setMessages(data.messages ?? []);
        }
      } catch {
        if (!cancelled) setLoadError('Could not reach the server. Check your connection.');
      }
    }

    loadSession();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Auto-sends a `?q=` query-param question once the session has loaded,
  // for the Chrome extension's "ask about this selection" flow — it
  // creates the session then navigates straight to `/chat/{id}?q=...`
  // rather than requiring a second manual step to type the question in.
  // Guarded by a ref (not just `messages.length === 0`) so React Strict
  // Mode's intentional double-invoke in development can't send it twice,
  // and the query param is stripped immediately via router.replace so a
  // page refresh afterward doesn't re-trigger the same auto-send.
  useEffect(() => {
    if (!session || autoAskedRef.current) return;
    const initialQuestion = searchParams.get('q');
    if (!initialQuestion || messages.length > 0) return;

    autoAskedRef.current = true;
    router.replace(`/chat/${sessionId}`);
    handleSend(initialQuestion);
    // handleSend and messages are intentionally omitted — this effect is
    // meant to fire exactly once, driven by `session` finishing its load,
    // not by every subsequent change to the message list handleSend
    // itself produces.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  useEffect(() => {
    scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  async function handleSend(question: string) {
    setAskError(null);
    setMessages((prev) => [...prev, { role: 'user', content: question }]);
    setIsAsking(true);

    // Placeholder assistant bubble that fills in as the stream arrives.
    setMessages((prev) => [...prev, { role: 'assistant', content: '' }]);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ sessionId, question }),
      });

      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => null);
        setAskError(data?.error ?? 'The AI did not respond. Try asking again.');
        setMessages((prev) => prev.slice(0, -1)); // drop the empty placeholder
        setIsAsking(false);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let rawBuffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        rawBuffer += decoder.decode(value, { stream: true });
        const { content, sources } = splitStreamedContent(rawBuffer);
        setMessages((prev) => {
          const next = [...prev];
          const last = next[next.length - 1];
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, content, sources: sources ?? last.sources };
          }
          return next;
        });
      }
    } catch {
      setAskError('The connection was interrupted. Try asking again.');
    } finally {
      setIsAsking(false);
    }
  }

  async function handleShare() {
    setIsSharing(true);
    try {
      const response = await fetch(`/api/chat/session/${sessionId}/share`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) {
        setAskError(data.error ?? 'Could not create a share link.');
        return;
      }
      await navigator.clipboard.writeText(`${window.location.origin}${data.shareUrl}`);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      setAskError('Could not create a share link. Check your connection.');
    } finally {
      setIsSharing(false);
    }
  }

  async function handleAddRelatedPages() {
    setIsAddingSources(true);
    setAskError(null);
    try {
      const response = await fetch(`/api/chat/session/${sessionId}/sources`, {
        method: 'POST',
        headers: withUserGeminiKeyHeader(),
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
      setSession((prev) =>
        prev ? { ...prev, additionalSources: [...prev.additionalSources, ...data.added] } : prev,
      );
    } catch {
      setAskError('Could not reach the server. Check your connection.');
    } finally {
      setIsAddingSources(false);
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
          headers: withUserGeminiKeyHeader(),
        });
        const data = await response.json();
        if (cancelled || !response.ok) return;

        setCrawlProgress({
          pagesFound: data.pagesFound,
          pagesScraped: data.pagesScraped,
          pagesLimit: data.pagesLimit,
        });
        if (data.addedSources?.length > 0) {
          setSession((prev) =>
            prev
              ? { ...prev, additionalSources: [...prev.additionalSources, ...data.addedSources] }
              : prev,
          );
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

    poll();
    const interval = setInterval(poll, CRAWL_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [crawlJobId, crawlStatus]);

  async function handleStartCrawl() {
    setCrawlStatus('starting');
    setAskError(null);
    try {
      const response = await fetch('/api/crawl', {
        method: 'POST',
        headers: withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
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

  function handleExport() {
    if (!session) return;
    const lines = [
      `# Conversation about ${session.site.title ?? session.site.url}`,
      `Source: ${session.site.url}`,
      '',
      ...messages.map((m) => `**${m.role === 'user' ? 'You' : 'Assistant'}:** ${m.content}`),
    ];
    const blob = new Blob([lines.join('\n\n')], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `chatsite-${sessionId}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <CitationPanelProvider>
      <div className="flex min-h-full flex-1 flex-col">
        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 pb-8 sm:px-6">
          {loadError ? (
            <p role="alert" className="mt-10 text-center text-(--clay-danger)">
              {loadError}
            </p>
          ) : session ? (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-3">
                <div className="flex-1">
                  <SitePreviewCard url={session.site.url} title={session.site.title} />
                </div>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label={shareCopied ? 'Link copied' : 'Copy a shareable link'}
                  onClick={handleShare}
                  isLoading={isSharing}
                >
                  {!isSharing && shareCopied ? (
                    <Check className="h-5 w-5 text-(--clay-success)" aria-hidden="true" />
                  ) : !isSharing ? (
                    <Share2 className="h-5 w-5" aria-hidden="true" />
                  ) : null}
                </Button>
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Export conversation as Markdown"
                  onClick={handleExport}
                >
                  <Download className="h-5 w-5" aria-hidden="true" />
                </Button>
              </div>

              {/* Whole-site chat: shows how many extra pages are grounding
                this conversation, and a way to pull in more. */}
              <div className="flex items-center gap-2 px-1 text-xs text-(--clay-text-muted)">
                <Globe2 className="h-3.5 w-3.5" aria-hidden="true" />
                {session.additionalSources.length > 0 ? (
                  <span>
                    Also grounded in {session.additionalSources.length} more page
                    {session.additionalSources.length === 1 ? '' : 's'} from this site
                  </span>
                ) : (
                  <span>Grounded in this one page</span>
                )}
                <button
                  type="button"
                  onClick={handleAddRelatedPages}
                  disabled={isAddingSources}
                  className="ml-1 inline-flex items-center gap-1 font-medium text-(--clay-primary) hover:underline disabled:opacity-60"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  {isAddingSources ? 'Looking…' : 'Add related pages'}
                </button>
              </div>

              {/* Full-site crawl: a slower, deeper alternative to "Add
                related pages" above — an async Firecrawl job covering up
                to CRAWL_PAGES_DISPLAY_CAP pages instead of a handful. */}
              {crawlStatus === 'idle' ? (
                <div className="px-1">
                  <button
                    type="button"
                    onClick={() => setCrawlStatus('confirm')}
                    className="inline-flex items-center gap-1 text-xs font-medium text-(--clay-primary) hover:underline"
                  >
                    <Search className="h-3 w-3" aria-hidden="true" />
                    Crawl entire site
                  </button>
                </div>
              ) : crawlStatus === 'confirm' ? (
                <div className="flex flex-wrap items-center gap-3 rounded-(--clay-radius-md) bg-black/5 px-3 py-2 text-xs text-(--clay-text-muted) dark:bg-white/5">
                  <span>
                    This may use up to {CRAWL_PAGES_DISPLAY_CAP} Firecrawl credits and take a minute
                    or two.
                  </span>
                  <button
                    type="button"
                    onClick={handleStartCrawl}
                    className="font-semibold text-(--clay-primary) hover:underline"
                  >
                    Start crawl
                  </button>
                  <button
                    type="button"
                    onClick={() => setCrawlStatus('idle')}
                    className="hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 px-1 text-xs text-(--clay-text-muted)">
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
            </div>
          ) : (
            <div className="flex items-center gap-4 rounded-(--clay-radius-lg) bg-(--clay-surface) p-4 shadow-[var(--clay-shadow-out)]">
              <Skeleton className="h-11 w-11 shrink-0 rounded-(--clay-radius-sm)" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          )}

          <div className="flex flex-1 flex-col gap-4 overflow-y-auto py-2" aria-live="polite">
            {messages.length === 0 && session ? (
              <p className="mt-8 text-center text-(--clay-text-muted)">
                Ask anything about {session.site.title ?? session.site.url}.
              </p>
            ) : null}
            {messages.map((message, index) => (
              <ChatBubble
                key={index}
                role={message.role}
                content={message.content}
                sources={message.sources}
                isStreaming={
                  isAsking && index === messages.length - 1 && message.role === 'assistant'
                }
              />
            ))}
            <div ref={scrollAnchorRef} />
          </div>

          {askError ? (
            <p role="alert" className="text-center text-sm text-(--clay-danger)">
              {askError}
            </p>
          ) : null}

          {session && messages.length === 0 && session.suggestedQuestions.length > 0 ? (
            <SuggestedQuestions
              questions={session.suggestedQuestions}
              onSelect={handleSend}
              disabled={isAsking}
            />
          ) : null}

          <div className="sticky bottom-4">
            <ChatComposer onSend={handleSend} disabled={isAsking || !session} />
          </div>
        </main>
      </div>
    </CitationPanelProvider>
  );
}
