'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  BookOpen,
  Search,
  Pencil,
  Share2,
  SlidersHorizontal,
  Layers,
  ArrowDown,
  RefreshCw,
  Link2Off,
  Download,
  Check,
  Globe2,
  Trash2,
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
import dynamic from 'next/dynamic';
import { SourcesPanel } from '@/components/chat/SourcesPanel';
const Reader = dynamic(() => import('@/components/chat/Reader'));
const ResearchTools = dynamic(() => import('@/components/chat/ResearchTools'), {
  loading: () => (
    <p role="status" className="text-sm">
      Opening tools…
    </p>
  ),
});

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: CitationSource[];
  interrupted?: boolean;
}

interface AdditionalSource {
  url: string;
  title: string | null;
}

interface SessionData {
  isShared?: boolean;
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
  const [showTools, setShowTools] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [excerpt, setExcerpt] = useState<CitationSource | null>(null);
  const [reader, setReader] = useState(false);
  const [search, setSearch] = useState(false);
  const [find, setFind] = useState('');
  function draft(value: string) {
    if (isAsking) return;
    const current = document.querySelector<HTMLTextAreaElement>('#chat-composer-input')?.value;
    if (current && current !== value && !window.confirm('Replace the unsent draft?')) return;
    if (window.innerWidth < 1100) setReader(false);
    window.dispatchEvent(new CustomEvent('chat-draft', { detail: value }));
  }
  const [retryQuestion, setRetryQuestion] = useState<string | null>(null);
  const [jump, setJump] = useState(false);
  const sourcesPanel = useRef<HTMLDialogElement>(null);
  const findBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (search) findBox.current?.focus();
  }, [search]);
  useEffect(() => {
    function navigate(e: KeyboardEvent) {
      if (
        !session ||
        e.repeat ||
        e.isComposing ||
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector('dialog[open]')
      )
        return;
      if (e.key === 'Escape' && search && !reader) {
        setSearch(false);
        setFind('');
        return;
      }
      if (
        e.target instanceof Element &&
        e.target.closest('input,textarea,select,[contenteditable]')
      )
        return;
      if (reader && window.innerWidth < 1100) return;
      if (e.key === 'r') {
        e.preventDefault();
        setExcerpt(null);
        setReader((v) => !v);
      }
      if (e.key === 's') {
        e.preventDefault();
        sourcesPanel.current?.showModal();
      }
      if (e.key === 'f') {
        e.preventDefault();
        setFind('');
        setSearch((v) => !v);
      }
    }
    window.addEventListener('keydown', navigate);
    return () => window.removeEventListener('keydown', navigate);
  }, [reader, session, search]);

  const addPages = useCallback(
    (pages: AdditionalSource[]) =>
      setSession((prev) =>
        prev
          ? {
              ...prev,
              additionalSources: Array.from(
                new Map(
                  [...prev.additionalSources, ...pages]
                    .filter((page) => page.url !== prev.site.url)
                    .map((page) => [page.url, page]),
                ).values(),
              ),
            }
          : prev,
      ),
    [],
  );
  const [isSharing, setIsSharing] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState<'idle' | 'confirm' | 'deleting'>('idle');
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
          prepared.pendingQuestions?.then((suggestedQuestions) => {
            if (!cancelled && suggestedQuestions.length)
              setSession((prev) => (prev ? { ...prev, suggestedQuestions } : prev));
          });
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
          const last: Message | undefined = data.messages?.at(-1);
          setRetryQuestion(last?.role === 'user' ? last.content : null);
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
        document.documentElement.scrollHeight - window.innerHeight - window.scrollY < 150;
      setJump(!following.current);
    }
    window.addEventListener('scroll', trackScroll, { passive: true });
    return () => window.removeEventListener('scroll', trackScroll);
  }, []);

  useEffect(() => {
    if (messages.length && following.current) {
      scrollAnchorRef.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
    }
  }, [messages]);

  async function handleSend(question: string, retry = false) {
    if (!session || activeRequest.current || !question.trim()) return;
    const request = new AbortController();
    activeRequest.current = request;
    following.current = true;
    setJump(false);
    setFind('');
    setSearch(false);
    setRetryQuestion(null);
    setAskError(null);
    setIsAsking(true);
    const previous = retry && messages.at(-1)?.role === 'assistant' ? messages.at(-1) : undefined;
    setMessages((prev) => {
      // Keep partial text readable after Stop, then replace it in place on retry.
      const history = retry && prev.at(-1)?.role === 'assistant' ? prev.slice(0, -1) : prev;
      const last = history.at(-1);
      const reuse = retry && last?.role === 'user' && last.content === question;
      return [
        ...history,
        ...(reuse ? [] : [{ role: 'user' as const, content: question }]),
        { role: 'assistant', content: '' },
      ];
    });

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
        body: JSON.stringify({ sessionId, question, retry }),
        signal: request.signal,
      });
      const answer = await readAnswer(response, (text) => {
        received = text;
        display.push(text);
      });
      await display.drain();
      replaceAnswer(answer.content, answer.sources);
    } catch (err) {
      if (previous) {
        setMessages((prev) => [...prev.slice(0, -1), previous]);
      } else if (received) {
        const partial = received;
        setMessages((prev) => [
          ...prev.slice(0, -1),
          { role: 'assistant', content: partial, interrupted: true },
        ]);
      } else setMessages((prev) => prev.slice(0, -1));
      setRetryQuestion(question);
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
    setAskError(null);
    try {
      const response = await fetch(`/api/chat/session/${sessionId}/share`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) {
        setAskError(data.error ?? 'Could not create a share link.');
        return;
      }
      setSession((prev) => (prev ? { ...prev, isShared: true } : prev));
      try {
        await navigator.clipboard.writeText(window.location.origin + data.shareUrl);
      } catch {
        setAskError('Sharing is on. Allow clipboard access to copy the link or revoke it below.');
        return;
      }
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2500);
    } catch {
      setAskError('Could not create a share link. Check your connection.');
    } finally {
      setIsSharing(false);
    }
  }

  async function revokeShare() {
    setIsSharing(true);
    try {
      const res = await fetch('/api/chat/session/' + sessionId + '/share', { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setSession((prev) => (prev ? { ...prev, isShared: false } : prev));
      setShareCopied(false);
      setAskError(null);
    } catch {
      setAskError('Could not revoke the link. Please try again.');
    } finally {
      setIsSharing(false);
    }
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
      try {
        sessionStorage.removeItem('chatsite:draft:' + sessionId);
      } catch {}
      router.replace('/');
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
      <div className="flex min-w-0 flex-1">
        {reader && session && (
          <Reader
            key={excerpt ? excerpt.siteUrl + ':' + excerpt.chunkIndex : 'reading'}
            excerpt={excerpt}
            sessionId={sessionId}
            pages={[session.site, ...session.additionalSources]}
            close={() => setReader(false)}
            ask={draft}
          />
        )}
        <div className="flex min-h-full min-w-0 flex-1 flex-col">
          <main className="conversation mx-auto flex w-full max-w-4xl min-w-0 flex-1 flex-col gap-4 px-4 pt-5 sm:px-7 sm:pt-7">
            {messages.length > 0 && (
              <h1 className="sr-only">{session?.site.title || 'Website conversation'}</h1>
            )}
            {loadError ? (
              <p role="alert" className="mt-10 text-center text-(--clay-danger)">
                {loadError}{' '}
                <button className="workspace-action" onClick={() => window.location.reload()}>
                  Retry
                </button>
              </p>
            ) : session ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-full min-w-0 sm:w-auto sm:flex-1">
                    <SitePreviewCard url={session.site.url} title={session.site.title} />
                  </div>
                  <button
                    type="button"
                    className="workspace-action"
                    aria-label="Website reader"
                    title="Website reader"
                    aria-expanded={reader}
                    onClick={() => {
                      setExcerpt(null);
                      setReader((v) => !v);
                    }}
                  >
                    <BookOpen size={16} />
                  </button>
                  <button
                    type="button"
                    className="workspace-action"
                    title="Find in conversation"
                    aria-label="Find in conversation"
                    aria-expanded={search}
                    onClick={() => {
                      setFind('');
                      setSearch((v) => !v);
                    }}
                  >
                    <Search size={16} />
                  </button>
                  <button
                    type="button"
                    className="workspace-action"
                    onClick={() => sourcesPanel.current?.showModal()}
                  >
                    <Layers size={15} /> Sources <span>{1 + session.additionalSources.length}</span>
                  </button>
                  <button
                    type="button"
                    className="workspace-action"
                    aria-expanded={toolsOpen}
                    onClick={() => {
                      setShowTools(true);
                      setToolsOpen(!toolsOpen);
                    }}
                  >
                    <SlidersHorizontal size={15} /> Tools
                  </button>
                  <SourcesPanel
                    openExcerpt={(source) => {
                      setExcerpt(source);
                      setReader(true);
                    }}
                    ref={sourcesPanel}
                    pages={[session.site, ...session.additionalSources]}
                    messages={messages}
                  />
                  <Button
                    variant="secondary"
                    size="icon"
                    title="Copy public link"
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
                    title="Export Markdown"
                    aria-label="Export conversation as Markdown"
                    onClick={handleExport}
                  >
                    <Download className="h-5 w-5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="secondary"
                    size="icon"
                    title="Delete chat"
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

                {session.isShared && (
                  <div className="shared-status">
                    <span>Anyone with the link can read this chat, including new messages.</span>
                    <button type="button" disabled={isSharing} onClick={revokeShare}>
                      <Link2Off size={14} /> Revoke link
                    </button>
                  </div>
                )}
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

                {showTools && (
                  <div hidden={!toolsOpen} id="research-tools">
                    <ResearchTools
                      sessionId={sessionId}
                      session={session}
                      add={addPages}
                      setAskError={setAskError}
                    />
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
              {search && (
                <label className="flex items-center gap-2 py-2">
                  <Search size={15} />
                  <input
                    className="w-full p-2"
                    type="search"
                    ref={findBox}
                    aria-label="Search messages"
                    placeholder="Search messages…"
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                  />
                  <span role="status">
                    {
                      messages.filter((m) => m.content.toLowerCase().includes(find.toLowerCase()))
                        .length
                    }
                  </span>
                </label>
              )}
              {messages.map((message, index) =>
                !message.content.toLowerCase().includes(find.toLowerCase()) ? null : (
                  <ChatBubble
                    key={index}
                    role={message.role}
                    content={message.content}
                    sources={message.sources}
                    isStreaming={
                      isAsking && index === messages.length - 1 && message.role === 'assistant'
                    }
                  />
                ),
              )}
              {!isAsking &&
                !find &&
                messages.at(-1)?.role === 'assistant' &&
                messages.at(-2)?.role === 'user' && (
                  <div className="flex flex-wrap items-center gap-3 text-xs text-(--clay-text-muted)">
                    <button className="turn-action" onClick={() => draft(messages.at(-2)!.content)}>
                      <Pencil size={13} /> Edit as new question
                    </button>
                    {!retryQuestion && (
                      <button
                        className="turn-action"
                        onClick={() => handleSend(messages.at(-2)!.content, true)}
                      >
                        <RefreshCw size={13} /> Regenerate
                      </button>
                    )}
                  </div>
                )}
              <div className="scroll-mb-32" ref={scrollAnchorRef} />
            </div>

            {retryQuestion && !isAsking && (
              <button
                type="button"
                className="workspace-action self-center"
                onClick={() => handleSend(retryQuestion, true)}
              >
                <RefreshCw size={14} /> Retry answer
              </button>
            )}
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

            <div className="composer-dock sticky bottom-0 z-10 pt-2 pb-4">
              {jump && messages.length > 0 && (
                <button
                  type="button"
                  aria-label="Jump to latest message"
                  className="jump-latest"
                  onClick={() => {
                    following.current = true;
                    scrollAnchorRef.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
                    setJump(false);
                  }}
                >
                  <ArrowDown size={18} />
                </button>
              )}
              <ChatComposer
                draftId={sessionId}
                onSources={() => sourcesPanel.current?.showModal()}
                onSend={handleSend}
                disabled={isAsking || !session}
                onStop={isAsking ? () => activeRequest.current?.abort() : undefined}
              />
            </div>
          </main>
        </div>
      </div>
    </CitationPanelProvider>
  );
}
