'use client';

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { X, ExternalLink } from 'lucide-react';
import { cx } from '@/lib/cx';
import type { CitationSource } from './CitationBadge';

interface CitationPanelContextValue {
  openSource: (source: CitationSource) => void;
}

const CitationPanelContext = createContext<CitationPanelContextValue | null>(null);

/**
 * Lets any CitationBadge deep in the message tree open the one shared
 * panel without prop-drilling a callback through ChatBubble -> Markdown ->
 * renderInline. Throws if used outside a provider (rather than silently
 * no-oping) so a badge rendered on a page that forgot to wrap in
 * CitationPanelProvider fails loudly during development, not with a
 * mysteriously dead click in production.
 */
export function useCitationPanel(): CitationPanelContextValue {
  const ctx = useContext(CitationPanelContext);
  if (!ctx) {
    throw new Error('useCitationPanel must be used within a CitationPanelProvider');
  }
  return ctx;
}

/**
 * Wraps a page's message thread and renders the single citation panel
 * instance for it. One panel shared across every citation badge on the
 * page (rather than each badge owning its own popover) means opening a
 * new source cleanly replaces whatever was open before, and the panel can
 * be a proper docked sidebar on desktop instead of a small floating
 * tooltip that gets clipped near screen edges.
 */
export function CitationPanelProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<CitationSource | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const openSource = useCallback((source: CitationSource) => setActive(source), []);
  const close = useCallback(() => setActive(null), []);

  // Moves focus into the panel when it opens (basic accessibility for a
  // dialog-like overlay) and lets Escape close it, matching the
  // click-outside-to-dismiss behavior the old per-badge popover had.
  useEffect(() => {
    if (!active) return;
    closeButtonRef.current?.focus();

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [active, close]);

  const matchPercent = active ? Math.round(Math.max(0, Math.min(1, active.similarity)) * 100) : 0;

  return (
    <CitationPanelContext.Provider value={{ openSource }}>
      {children}

      {active ? (
        <>
          {/* Backdrop — click to dismiss, same as the old popover's
              click-outside handler. */}
          <button
            type="button"
            aria-label="Close source panel"
            onClick={close}
            className="fixed inset-0 z-30 cursor-default bg-black/20 backdrop-blur-[1px]"
          />

          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`Source ${active.index}`}
            className={cx(
              'fixed z-40 flex flex-col bg-(--clay-surface) shadow-[var(--clay-shadow-out)]',
              // Bottom sheet on mobile so it's reachable with a thumb;
              // right-docked sidebar from the sm breakpoint up, echoing
              // the SessionSidebar already used elsewhere in the app.
              'inset-x-0 bottom-0 max-h-[75vh] rounded-t-(--clay-radius-lg) p-5',
              'sm:inset-y-0 sm:right-0 sm:left-auto sm:h-full sm:max-h-none sm:w-[380px] sm:rounded-t-none sm:rounded-l-(--clay-radius-lg) sm:p-6',
            )}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="mb-1 block text-xs font-medium text-(--ui-link)">
                  Source {active.index} · Excerpt {active.chunkIndex + 1}
                </span>
                <h2 className="truncate text-sm font-semibold text-(--clay-text)">
                  {active.siteTitle ?? active.siteUrl}
                </h2>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={close}
                aria-label="Close source panel"
                className="shrink-0 rounded-full p-1.5 text-(--clay-text-muted) transition-colors hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mb-4 flex items-center gap-2">
              <span
                className="h-1.5 w-16 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"
                role="img"
                aria-label={`${matchPercent}% match to your question`}
              >
                <span
                  className="block h-full rounded-full bg-(--clay-primary)"
                  style={{ width: `${matchPercent}%` }}
                />
              </span>
              <span className="text-xs text-(--clay-text-muted)">{matchPercent}% match</span>
            </div>

            <div className="min-h-0 overflow-y-auto rounded-(--clay-radius-md) border border-(--ui-line) bg-(--ui-field) p-4 text-sm leading-relaxed whitespace-pre-wrap text-(--clay-text)">
              &ldquo;{active.snippet}&rdquo;
            </div>

            <a
              href={active.siteUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-(--ui-link) hover:underline"
            >
              Open source page
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </aside>
        </>
      ) : null}
    </CitationPanelContext.Provider>
  );
}
