'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Share2,
  Download,
  Check,
  Globe2,
  Plus,
  Search,
  Table2,
  Trash2,
  GitCompare,
  Code2,
} from 'lucide-react';
import { SitePreviewCard } from '@/components/chat/SitePreviewCard';
import { ChatBubble } from '@/components/chat/ChatBubble';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { SuggestedQuestions } from '@/components/chat/SuggestedQuestions';
import type { CitationSource } from '@/components/chat/CitationBadge';
import { CitationPanelProvider } from '@/components/chat/CitationPanel';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { withUserGeminiKeyHeader } from '@/lib/user-gemini-key';
import { withUserFirecrawlKeyHeader } from '@/lib/user-firecrawl-key';
import { takePreparedChat } from '@/lib/chat-start';
import { AnswerError, createAnswerDisplay, readAnswer } from '@/lib/answer-stream';
import { EXTRACTION_PRESETS } from '@/lib/ai/extraction-presets';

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
  changedSinceLastMessage: AdditionalSource[];
}

interface WidgetState {
  publicKey: string;
  allowedOrigin: string;
  isActive: boolean;
  embedSnippet: string;
}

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

export default function ChatPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  return <Conversation key={sessionId} sessionId={sessionId} />;
}

function Conversation({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status: authStatus } = useSession();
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
  const [extractStatus, setExtractStatus] = useState<
    'idle' | 'choosing' | 'loading' | 'done' | 'error'
  >('idle');
  const [extractResult, setExtractResult] = useState<ExtractionResultState | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [deleteStatus, setDeleteStatus] = useState<'idle' | 'confirm' | 'deleting'>('idle');
  const [compareStatus, setCompareStatus] = useState<'idle' | 'entering' | 'loading'>('idle');
  const [compareUrl, setCompareUrl] = useState('');
  const [dismissedChangeBanner, setDismissedChangeBanner] = useState(false);
  const [widgetPanelOpen, setWidgetPanelOpen] = useState(false);
  const [widgetStatus, setWidgetStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [widget, setWidget] = useState<WidgetState | null>(null);
  const [widgetError, setWidgetError] = useState<string | null>(null);
  const [snippetCopied, setSnippetCopied] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const following = useRef(true);
  const scrollAnchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadSession() {
      try {
        // Let React dispose any provisional Strict Mode mount before consuming the handoff.
        await Promise.resolve();
        if (cancelled) return;
        const prepared = takePreparedChat(sessionId);
        if (prepared) {
          setSession(prepared);
          return;
        }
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
      activeRequest.current?.abort();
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
    function trackScroll() {
      following.current =
        document.documentElement.scrollHeight - window.innerHeight - window.scrollY < 120;
    }
    window.addEventListener('scroll', trackScroll, { passive: true });
    return () => window.removeEventListener('scroll', trackScroll);
  }, []);

  useEffect(() => {
    if (messages.length && following.current) {
      scrollAnchorRef.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
    }
  }, [messages]);

  async function handleSend(question: string) {
    if (!session || activeRequest.current || !question.trim()) return;
    const request = new AbortController();
    activeRequest.current = request;
    following.current = true;
    setAskError(null);
    setIsAsking(true);
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: question },
      { role: 'assistant', content: '' },
    ]);

    function replaceAnswer(content: string, sources?: CitationSource[]) {
      setMessages((prev) => [...prev.slice(0, -1), { role: 'assistant', content, sources }]);
    }
    const display = createAnswerDisplay(replaceAnswer, request.signal);
    let received = '';
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(
          withUserGeminiKeyHeader({
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          }),
        ),
        body: JSON.stringify({ sessionId, question }),
        signal: request.signal,
      });
      const answer = await readAnswer(response, (text) => {
        received = text;
        display.push(text);
      });
      await display.drain();
      replaceAnswer(answer.content, answer.sources);
    } catch (err) {
      if (received) replaceAnswer(received);
      else setMessages((prev) => prev.slice(0, -1));
      if (!request.signal.aborted) {
        setAskError(
          err instanceof AnswerError
            ? err.message
            : 'The connection was interrupted. Try asking again.',
        );
      }
    } finally {
      display.dispose();
      activeRequest.current = null;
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
      setSession((prev) =>
        prev ? { ...prev, additionalSources: [...prev.additionalSources, ...data.added] } : prev,
      );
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
      setSession((prev) =>
        prev ? { ...prev, additionalSources: [...prev.additionalSources, ...data.added] } : prev,
      );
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

  async function handleDeleteSession() {
    setDeleteStatus('deleting');
    try {
      const response = await fetch(`/api/chat/session/${sessionId}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) {
        const data = await response.json().catch(() => ({}));
        setAskError(data.error ?? 'Could not delete this chat.');
        setDeleteStatus('idle');
        return;
      }
      router.push('/');
    } catch {
      setAskError('Could not reach the server. Check your connection.');
      setDeleteStatus('idle');
    }
  }

  /**
   * Opens the embed panel, loading (or lazily creating) this session's
   * widget. Loading and creating share one handler since from the
   * user's point of view "open the embed panel" and "set up embedding"
   * are the same action the first time — the backend's create is
   * idempotent, so calling it even when a widget might already exist is
   * always safe.
   */
  async function handleOpenWidgetPanel() {
    setWidgetPanelOpen(true);
    if (widget) return; // already loaded this session
    setWidgetStatus('loading');
    setWidgetError(null);
    try {
      const getResponse = await fetch(`/api/chat/session/${sessionId}/widget`);
      const getData = await getResponse.json();
      if (getResponse.ok && getData.widget) {
        setWidget(getData.widget);
        setWidgetStatus('ready');
        return;
      }

      const createResponse = await fetch(`/api/chat/session/${sessionId}/widget`, {
        method: 'POST',
      });
      const createData = await createResponse.json();
      if (!createResponse.ok) {
        setWidgetError(createData.error ?? 'Could not create an embed for this chat.');
        setWidgetStatus('error');
        return;
      }
      setWidget(createData.widget);
      setWidgetStatus('ready');
    } catch {
      setWidgetError('Could not reach the server. Check your connection.');
      setWidgetStatus('error');
    }
  }

  async function handleToggleWidgetActive() {
    if (!widget) return;
    const nextActive = !widget.isActive;
    try {
      const response = await fetch(`/api/chat/session/${sessionId}/widget`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const data = await response.json();
      if (!response.ok) {
        setWidgetError(data.error ?? 'Could not update the embed.');
        return;
      }
      setWidget(data.widget);
    } catch {
      setWidgetError('Could not reach the server. Check your connection.');
    }
  }

  function handleCopySnippet() {
    if (!widget) return;
    navigator.clipboard.writeText(widget.embedSnippet).then(() => {
      setSnippetCopied(true);
      setTimeout(() => setSnippetCopied(false), 2000);
    });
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
        <main className="mx-auto flex w-full max-w-4xl min-w-0 flex-1 flex-col gap-6 px-4 pt-6 pb-6 sm:px-7 sm:pt-8">
          {loadError ? (
            <p role="alert" className="mt-10 text-center text-(--clay-danger)">
              {loadError}
            </p>
          ) : session ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-full min-w-0 sm:w-auto sm:flex-1">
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
                <Button
                  variant="secondary"
                  size="icon"
                  aria-label="Delete this chat"
                  onClick={() => setDeleteStatus('confirm')}
                >
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </Button>
                {authStatus === 'authenticated' ? (
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label="Embed this chat on your site"
                    onClick={handleOpenWidgetPanel}
                  >
                    <Code2 className="h-5 w-5" aria-hidden="true" />
                  </Button>
                ) : null}
              </div>

              {widgetPanelOpen ? (
                <div className="flex flex-col gap-2 rounded-(--clay-radius-md) bg-black/5 px-3 py-3 text-xs dark:bg-white/5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-(--clay-text)">Embed this chat</span>
                    <button
                      type="button"
                      onClick={() => setWidgetPanelOpen(false)}
                      className="text-(--clay-text-muted) hover:underline"
                    >
                      Close
                    </button>
                  </div>

                  {widgetStatus === 'loading' ? (
                    <p className="text-(--clay-text-muted)">Setting up your embed…</p>
                  ) : widgetStatus === 'error' ? (
                    <p className="text-(--clay-danger)">{widgetError}</p>
                  ) : widget ? (
                    <>
                      <p className="text-(--clay-text-muted)">
                        Paste this into your site&apos;s HTML — it only works when embedded on{' '}
                        <span className="font-medium text-(--clay-text)">
                          {widget.allowedOrigin}
                        </span>
                        , the page this chat is grounded in.
                      </p>
                      <pre className="overflow-x-auto rounded-(--clay-radius-sm) bg-black/80 p-2 text-[11px] text-white">
                        <code>{widget.embedSnippet}</code>
                      </pre>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handleCopySnippet}
                          className="font-medium text-(--ui-link) hover:underline"
                        >
                          {snippetCopied ? 'Copied!' : 'Copy snippet'}
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleWidgetActive}
                          className="font-medium hover:underline"
                        >
                          {widget.isActive ? 'Disable embed' : 'Enable embed'}
                        </button>
                      </div>
                      {!widget.isActive ? (
                        <p className="text-(--clay-text-muted)">
                          Disabled — the embed won&apos;t answer questions on your site until you
                          re-enable it.
                        </p>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}

              {deleteStatus !== 'idle' ? (
                <div className="flex flex-wrap items-center gap-3 rounded-(--clay-radius-md) bg-black/5 px-3 py-2 text-xs text-(--clay-text-muted) dark:bg-white/5">
                  <span>Delete this chat? This can&apos;t be undone.</span>
                  <button
                    type="button"
                    onClick={handleDeleteSession}
                    disabled={deleteStatus === 'deleting'}
                    className="font-semibold text-(--clay-danger) hover:underline disabled:opacity-60"
                  >
                    {deleteStatus === 'deleting' ? 'Deleting…' : 'Delete'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteStatus('idle')}
                    className="hover:underline"
                  >
                    Cancel
                  </button>
                </div>
              ) : null}

              {/* Change detection: a scheduled recheck (see
                /api/cron/recheck-sites) found a linked page's content
                has genuinely changed since this conversation's last
                message — answers from before may no longer reflect
                what's actually on the page now. */}
              {!dismissedChangeBanner && session.changedSinceLastMessage.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 rounded-(--clay-radius-md) bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
                  <span>
                    {session.changedSinceLastMessage.length === 1
                      ? `"${session.changedSinceLastMessage[0]!.title ?? session.changedSinceLastMessage[0]!.url}" has`
                      : `${session.changedSinceLastMessage.length} linked pages have`}{' '}
                    changed since your last message here — earlier answers may be out of date.
                  </span>
                  <button
                    type="button"
                    onClick={() => setDismissedChangeBanner(true)}
                    className="ml-auto font-medium hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
              ) : null}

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
                      This may use up to {CRAWL_PAGES_DISPLAY_CAP} Firecrawl credits and take a
                      minute or two.
                    </span>
                    <button
                      type="button"
                      onClick={handleStartCrawl}
                      className="font-semibold text-(--ui-link) hover:underline"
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
                  <div className="px-1 text-xs text-(--clay-text-muted)">
                    Extracting from the page…
                  </div>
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
                                  <td
                                    key={col.key}
                                    className="px-3 py-2 align-top text-(--clay-text)"
                                  >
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

          <div
            className="flex min-w-0 flex-1 flex-col gap-4 py-2 sm:gap-5"
            aria-live="polite"
            aria-busy={isAsking}
          >
            {messages.length === 0 && session ? (
              <div className="mx-auto my-8 max-w-lg text-center sm:my-14">
                <span className="feature-icon mb-4">
                  <Globe2 className="size-5" aria-hidden="true" />
                </span>
                <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                  Ask about this page
                </h1>
                <p className="mt-2 text-sm break-words text-(--clay-text-muted)">
                  {session.site.title ?? session.site.url}
                </p>
              </div>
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
            <div className="scroll-mb-32" ref={scrollAnchorRef} />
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

          <div className="sticky bottom-0 z-10 bg-(--clay-bg) pt-2 pb-3">
            <ChatComposer
              onSend={handleSend}
              disabled={isAsking || !session}
              onStop={isAsking ? () => activeRequest.current?.abort() : undefined}
            />
          </div>
        </main>
      </div>
    </CitationPanelProvider>
  );
}
