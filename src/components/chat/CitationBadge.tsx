'use client';

import { cx } from '@/lib/cx';
import { useCitationPanel } from './CitationPanel';

export interface CitationSource {
  index: number;
  siteUrl: string;
  siteTitle: string | null;
  snippet: string;
  /** Cosine similarity (0-1) between the question and this excerpt, shown in the panel as a match indicator. */
  similarity: number;
  /** Position of this excerpt within its source page. */
  chunkIndex: number;
}

/**
 * Renders a Gemini-emitted inline `[n]` citation marker as a small,
 * clickable superscript badge. Clicking opens the shared CitationPanel
 * with the actual retrieved excerpt the model cited, its match strength,
 * and a link to the source page — the concrete proof behind "grounded in
 * the real page" that a screenshot readme claim alone can't provide.
 *
 * `source` can be undefined (the model cited a number that doesn't match
 * anything in the sources list — see buildCitedSources' comment on why
 * that's silently dropped there); renders as a plain, non-interactive
 * "[n]" in that case rather than a badge that opens onto nothing.
 */
export function CitationBadge({ index, source }: { index: number; source?: CitationSource }) {
  const { openSource } = useCitationPanel();

  if (!source) {
    return <sup className="text-(--clay-text-muted)">[{index}]</sup>;
  }

  return (
    <button
      type="button"
      onClick={() => openSource(source)}
      aria-label={`Show source ${index}`}
      className={cx(
        'mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 align-super text-[10px] font-semibold',
        'bg-(--clay-primary-tint) text-(--clay-primary) transition-colors hover:bg-(--clay-primary) hover:text-white',
      )}
    >
      {index}
    </button>
  );
}
