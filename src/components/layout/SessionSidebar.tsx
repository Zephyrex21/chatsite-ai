'use client';

import { HelpButton } from './ShortcutHelp';
import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useSession, signIn } from 'next-auth/react';
import { MessageSquare, Plus, Trash2, X, Pin, PinOff, Pencil, Ellipsis } from 'lucide-react';
import { Brand } from './Brand';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { cx } from '@/lib/cx';

interface SessionSummary {
  name?: string;
  pinned?: boolean;
  id: string;
  site: { url: string; title: string | null };
  messageCount: number;
  updatedAt: string;
}

function dayGroup(timestamp: string) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return 'Earlier';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  date.setHours(0, 0, 0, 0);
  const age = Math.round((today.getTime() - date.getTime()) / 86400000);
  return age <= 0 ? 'Today' : age === 1 ? 'Yesterday' : age < 7 ? 'Past week' : 'Earlier';
}

export function SessionSidebar({
  onNavigate,
  onClose,
}: {
  onNavigate?: () => void;
  onClose?: () => void;
}) {
  const { status } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const filter = query.trim().toLowerCase();
  const matches = sessions?.filter(({ site, name }) =>
    [name, site.title, site.url].some((value) => value?.toLowerCase().includes(filter)),
  );
  const [options, setOptions] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  function changeOptions(id: string | null) {
    setOptions(id);
    setEditing(false);
    setSaveError(false);
  }
  async function savePreference(id: string, change: { name: string } | { pinned: boolean }) {
    if (saving) return;
    setSaving(true);
    setSaveError(false);
    try {
      const result = await fetch('/api/chat/sessions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...change }),
      });
      if (!result.ok) throw Error();
      changeOptions(null);
      setReload((n) => n + 1);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (status !== 'authenticated') return;
    const group = ++generation.current;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        try {
          const path = '/api/chat/sessions' + (filter ? '?q=' + encodeURIComponent(filter) : '');
          const response = await fetch(path, { signal: controller.signal });
          if (!response.ok) throw new Error();
          const data = await response.json();
          if (group !== generation.current || controller.signal.aborted) return;
          setSessions(data.sessions ?? []);
          setCursor(data.nextCursor ?? null);
          setError(null);
        } catch {
          if (!controller.signal.aborted) setError('Could not load your history.');
        }
      },
      filter ? 250 : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [status, pathname, filter, reload]);

  async function more() {
    if (!cursor || busy) return;
    const group = generation.current;
    setBusy(true);
    try {
      const response = await fetch(
        '/api/chat/sessions?' + new URLSearchParams({ cursor, q: filter }),
      );
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (group !== generation.current) return;
      setSessions((prev) =>
        Array.from(
          new Map([...(prev ?? []), ...data.sessions].map((row) => [row.id, row])).values(),
        ),
      );
      setCursor(data.nextCursor ?? null);
    } catch {
      if (group === generation.current) setError('Could not load more chats.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Deletes a session and, since the delete is unconditional once
   * confirmed, updates local state optimistically rather than
   * re-fetching the whole list — one less round trip for something the
   * user just explicitly confirmed. A 404 (already gone — e.g. deleted
   * from another tab) is treated the same as success, since the end
   * state the user wants is identical either way.
   */
  async function handleDelete(id: string) {
    setDeleteError(false);
    setDeletingId(id);
    try {
      const response = await fetch(`/api/chat/session/${id}`, { method: 'DELETE' });
      if (response.ok || response.status === 404) {
        try {
          sessionStorage.removeItem('chatsite:draft:' + id);
        } catch {}
        setSessions((prev) => (prev ? prev.filter((s) => s.id !== id) : prev));
        if (pathname === `/chat/${id}`) {
          router.replace('/');
        }
      } else setDeleteError(true);
    } catch {
      setDeleteError(true);
    } finally {
      setDeletingId(null);
      setPendingDeleteId(null);
    }
  }

  return (
    <aside className="flex h-full w-full flex-col gap-5 overflow-y-auto p-4">
      <div className="flex items-center justify-between gap-2 px-1">
        <Brand />
        {onClose && (
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close chat history">
            <X className="size-4" aria-hidden="true" />
          </Button>
        )}
      </div>
      <Link
        href="/"
        onClick={onNavigate}
        className="inline-flex min-h-11 items-center gap-2 rounded-(--clay-radius-sm) bg-(--clay-primary) px-3 text-sm font-bold text-white hover:bg-(--clay-primary-dark)"
      >
        <Plus className="size-4" aria-hidden="true" />
        New chat
      </Link>

      <div className="flex-1">
        <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-(--clay-text-muted) uppercase">
          History
        </h2>

        {status === 'loading' ? (
          <div className="space-y-2 px-1">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : status === 'unauthenticated' ? (
          <div className="rounded-(--clay-radius-md) bg-(--clay-surface) p-4 text-sm shadow-[var(--clay-shadow-in)]">
            <p className="text-(--clay-text-muted)">
              Sign in to save your conversations and pick up where you left off.
            </p>
            <Button size="md" className="mt-3 w-full" onClick={() => signIn()}>
              Sign in
            </Button>
          </div>
        ) : error ? (
          <p className="px-1 text-sm text-(--clay-danger)">
            {error}{' '}
            <button
              onClick={() => {
                setError(null);
                setReload((n) => n + 1);
              }}
            >
              Retry
            </button>
          </p>
        ) : sessions === null ? (
          <div className="space-y-2 px-1">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : sessions.length === 0 && !query ? (
          <p className="px-1 text-sm text-(--clay-text-muted)">
            No conversations yet — paste a URL to start one.
          </p>
        ) : (
          <>
            <input
              type="search"
              aria-label="Search chat history"
              placeholder="Search title or URL"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="mb-3 w-full rounded-xl border border-(--ui-line) bg-(--clay-surface) px-3 py-2.5 text-sm"
            />
            {matches?.length === 0 && (
              <p role="status" className="text-sm text-(--clay-text-muted)">
                No matching conversations.
              </p>
            )}
            {deleteError && (
              <p role="alert" className="my-2 text-sm text-(--clay-danger)">
                Couldn’t delete this chat. Try again.
              </p>
            )}
            <ul className="space-y-1">
              {matches?.map((session, index) => {
                const group = session.pinned ? 'Pinned' : dayGroup(session.updatedAt);
                const heading =
                  index === 0 ||
                  group !==
                    (matches[index - 1]!.pinned
                      ? 'Pinned'
                      : dayGroup(matches[index - 1]!.updatedAt));

                const isActive = pathname === `/chat/${session.id}`;

                if (pendingDeleteId === session.id) {
                  return (
                    <li key={session.id}>
                      <div className="flex flex-wrap items-center gap-2 rounded-(--clay-radius-sm) bg-(--clay-surface) px-3 py-2 text-xs shadow-[var(--clay-shadow-in)]">
                        <span className="text-(--clay-text-muted)">Delete this chat?</span>
                        <button
                          type="button"
                          onClick={() => handleDelete(session.id)}
                          disabled={deletingId === session.id}
                          className="font-semibold text-(--clay-danger) hover:underline disabled:opacity-60"
                        >
                          {deletingId === session.id ? 'Deleting…' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteId(null)}
                          className="text-(--clay-text-muted) hover:underline"
                        >
                          Cancel
                        </button>
                      </div>
                    </li>
                  );
                }

                const Icon = session.pinned ? Pin : MessageSquare;
                return (
                  <li key={session.id}>
                    {heading && (
                      <h3 className="px-2 pt-3 pb-1 text-xs font-semibold text-(--clay-text-muted)">
                        {group}
                      </h3>
                    )}
                    <div className="relative">
                      <Link
                        href={`/chat/${session.id}`}
                        onClick={onNavigate}
                        aria-current={isActive ? 'page' : undefined}
                        className={cx(
                          'flex items-center gap-2 rounded-(--clay-radius-sm) py-3 pr-20 pl-2 text-sm transition-shadow',
                          isActive
                            ? 'bg-(--clay-surface) shadow-[var(--clay-shadow-in)]'
                            : 'hover:bg-(--clay-surface)/60',
                        )}
                      >
                        <Icon
                          className="h-4 w-4 shrink-0 text-(--clay-text-muted)"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {session.name ?? session.site.title ?? session.site.url}
                        </span>
                      </Link>
                      <button
                        type="button"
                        aria-expanded={options === session.id}
                        aria-label="Chat options"
                        className="absolute top-1/2 right-10 -translate-y-1/2 rounded-xl p-2.5 hover:bg-(--ui-field)"
                        onClick={() => changeOptions(options === session.id ? null : session.id)}
                      >
                        <Ellipsis size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          changeOptions(null);
                          setPendingDeleteId(session.id);
                        }}
                        aria-label="Delete this chat"
                        className="absolute top-1/2 right-0 -translate-y-1/2 rounded-full p-2.5 text-(--clay-text-muted) opacity-50 transition-opacity hover:bg-black/5 hover:opacity-100 focus-visible:opacity-100 dark:hover:bg-white/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    {options === session.id && (
                      <div
                        className="rounded-xl border border-(--ui-line) bg-(--clay-surface) p-2 text-xs"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            changeOptions(null);
                          }
                        }}
                      >
                        {editing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void savePreference(session.id, {
                                name: String(
                                  new FormData(e.currentTarget).get('title') ?? '',
                                ).trim(),
                              });
                            }}
                          >
                            <input
                              name="title"
                              maxLength={80}
                              aria-label="Chat name"
                              defaultValue={session.name ?? session.site.title?.slice(0, 80) ?? ''}
                              placeholder="Use original title"
                              className="w-full rounded-lg border border-(--ui-line) p-2 text-base"
                            />
                            <div className="flex justify-between">
                              <button
                                className="p-2"
                                type="button"
                                onClick={() => changeOptions(null)}
                              >
                                Cancel
                              </button>
                              <button
                                disabled={saving}
                                className="p-2 font-bold text-(--ui-link)"
                                type="submit"
                              >
                                Save name
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex flex-wrap justify-around">
                            <button
                              disabled={saving}
                              type="button"
                              className="turn-action"
                              onClick={() =>
                                savePreference(session.id, { pinned: !session.pinned })
                              }
                            >
                              {session.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                              {session.pinned ? 'Unpin' : 'Pin'}
                            </button>
                            <button
                              className="turn-action"
                              type="button"
                              onClick={() => setEditing(true)}
                            >
                              <Pencil size={14} />
                              Rename
                            </button>
                          </div>
                        )}
                        {saveError && <p role="alert">Couldn’t save. Try again.</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {cursor && (
              <Button
                variant="ghost"
                className="mt-2 w-full text-xs"
                isLoading={busy}
                onClick={more}
              >
                Load older chats
              </Button>
            )}
          </>
        )}
      </div>
      <HelpButton />
    </aside>
  );
}
