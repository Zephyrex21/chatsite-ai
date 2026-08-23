'use client';

import { useEffect, useRef, useState } from 'react';
import { cx } from '@/lib/cx';

export interface CitationSource {
  index: number;
  siteUrl: string;
  siteTitle: string | null;
  snippet: string;
}

/**
 * Renders a Gemini-emitted inline `[n]` citation marker as a small,
 * clickable superscript badge. Clicking reveals the actual retrieved
 * excerpt the model cited — the concrete proof behind "grounded in the
 * real page" that a screenshot readme claim alone can't provide.
 *
 * `source` can be undefined (the model cited a number that doesn't match
 * anything in the sources list — see buildCitedSources' comment on why
 * that's silently dropped there); renders as a plain, non-interactive
 * "[n]" in that case rather than a badge that opens onto nothing.
 */
export function CitationBadge({ index, source }: { index: number; source?: CitationSource }) {
  const [isOpen, setIsOpen] = useState(false);
  const panelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsOpen(false);
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  if (!source) {
    return <sup className="text-(--clay-text-muted)">[{index}]</sup>;
  }

  return (
    <span ref={panelRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setIsOpen((open) => !open)}
        aria-expanded={isOpen}
        aria-label={`Show source ${index}`}
        className={cx(
          'mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 align-super text-[10px] font-semibold',
          'bg-(--clay-primary-tint) text-(--clay-primary) transition-colors hover:bg-(--clay-primary) hover:text-white',
        )}
      >
        {index}
      </button>

      {isOpen ? (
        <span
          role="dialog"
          aria-label={`Source ${index}`}
          className="absolute bottom-full left-1/2 z-20 mb-2 w-64 -translate-x-1/2 rounded-(--clay-radius-md) bg-(--clay-surface) p-3 text-left text-xs leading-relaxed whitespace-normal text-(--clay-text) shadow-[var(--clay-shadow-out)]"
        >
          <span className="mb-1 block truncate font-semibold text-(--clay-text-muted)">
            {source.siteTitle ?? source.siteUrl}
          </span>
          <span className="block">&ldquo;{source.snippet}&rdquo;</span>
        </span>
      ) : null}
    </span>
  );
}
