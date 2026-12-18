import type { RefObject } from 'react';
import { ArrowUpRight, Layers, X } from 'lucide-react';
import type { CitationSource } from './CitationBadge';

export function SourcesPanel({
  ref,
  pages,
  messages,
  openExcerpt,
}: {
  openExcerpt: (source: CitationSource) => void;
  ref: RefObject<HTMLDialogElement | null>;
  pages: { url: string; title: string | null }[];
  messages: { sources?: CitationSource[] }[];
}) {
  const passages = new Map<string, CitationSource>();
  for (const message of messages)
    for (const source of message.sources ?? []) {
      passages.set(source.siteUrl + '#' + source.chunkIndex, source);
    }
  return (
    <dialog
      className="sources-panel"
      aria-label="Conversation sources"
      ref={ref}
      onClick={(event) => {
        if (event.target === event.currentTarget) ref.current?.close();
      }}
    >
      <div className="flex min-h-full flex-col gap-5 p-5">
        <header className="flex items-center gap-2">
          <Layers size={18} />
          <h2 className="flex-1 text-lg font-bold">Sources</h2>
          <button
            className="workspace-action"
            aria-label="Close sources"
            onClick={() => ref.current?.close()}
          >
            <X size={16} />
          </button>
        </header>
        {pages.map((site, index) => (
          <section className="source-entry" key={site.url}>
            <small>{index ? 'Linked page' : 'Main page'}</small>
            <a
              className="flex items-start gap-2 font-semibold"
              href={site.url}
              target="_blank"
              rel="noreferrer"
            >
              <span className="flex-1 wrap-anywhere">{site.title || site.url}</span>
              <ArrowUpRight size={16} />
            </a>
            {site.title && <p className="truncate text-xs text-(--clay-text-muted)">{site.url}</p>}
            {[...passages.values()]
              .filter((s) => s.siteUrl === site.url)
              .map((s) => (
                <details key={s.chunkIndex}>
                  <summary>Excerpt {s.chunkIndex + 1}</summary>
                  <blockquote>{s.snippet}</blockquote>
                  <button
                    className="workspace-action mt-2"
                    onClick={() => {
                      ref.current?.close();
                      openExcerpt(s);
                    }}
                  >
                    Show in Reader
                  </button>
                </details>
              ))}
          </section>
        ))}
        {!passages.size && (
          <p className="text-sm text-(--clay-text-muted)">
            Cited passages will appear here as you chat.
          </p>
        )}
      </div>
    </dialog>
  );
}
