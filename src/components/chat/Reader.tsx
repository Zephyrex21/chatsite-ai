'use client';
import { useEffect, useState, useRef } from 'react';
import { ExternalLink, X, Search, TextSelect } from 'lucide-react';
import { Markdown } from './Markdown';
type Page = { title: string | null; url: string };
export default function Reader({
  sessionId,
  pages,
  close,
  ask,
}: {
  sessionId: string;
  pages: Page[];
  close: () => void;
  ask: (value: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const dismiss = useRef(close);
  useEffect(() => {
    dismiss.current = close;
  }, [close]);
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) dismiss.current();
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, []);
  const body = useRef<HTMLDivElement>(null);
  const site = pages[index] ?? pages[0]!;
  useEffect(() => {
    const abort = new AbortController();
    fetch('/api/chat/session/' + sessionId + '?reader=' + encodeURIComponent(site.url), {
      signal: abort.signal,
      cache: 'no-store',
    })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!abort.signal.aborted) setText(data.text || '');
      })
      .catch(() => {
        if (!abort.signal.aborted) setText('');
      });
    return () => abort.abort();
  }, [sessionId, site.url, reload]);
  const filter = query.trim().toLowerCase();
  const paragraphs = filter
    ? text?.split(/\n\s*\n/).filter((p) => p.toLowerCase().includes(filter))
    : undefined;
  return (
    <aside className="reader" aria-label="Website reader">
      <div className="flex items-center gap-2">
        <strong className="flex-1">Reader</strong>
        <a
          className="workspace-action"
          href={site.url}
          target="_blank"
          rel="noreferrer"
          aria-label="Open original website"
        >
          <ExternalLink size={16} />
        </a>
        <button className="workspace-action" aria-label="Close reader" onClick={close}>
          <X size={16} />
        </button>
      </div>
      <select
        className="w-full truncate font-semibold"
        aria-label="Page to read"
        value={index}
        onChange={(e) => {
          setText(null);
          setQuery('');
          setSelection('');
          setIndex(Number(e.target.value));
        }}
      >
        {pages.map((p, i) => (
          <option key={p.url} value={i}>
            {p.title || p.url}
          </option>
        ))}
      </select>
      <label className="flex items-center gap-2">
        <Search size={15} />
        <input
          type="search"
          className="min-w-0 flex-1"
          aria-label="Find passages"
          placeholder="Find passages"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelection('');
          }}
        />
      </label>
      <div
        ref={body}
        className="min-h-0 flex-1 overflow-y-auto text-sm leading-7 wrap-anywhere"
        onPointerUp={() => {
          const s = window.getSelection();
          setSelection(
            s && body.current?.contains(s.anchorNode) && body.current.contains(s.focusNode)
              ? s.toString().trim().slice(0, 1200)
              : '',
          );
        }}
      >
        {text === null ? (
          <p role="status">Opening page…</p>
        ) : !text ? (
          <button
            className="workspace-action"
            onClick={() => {
              setText(null);
              setReload((v) => v + 1);
            }}
          >
            Retry loading page
          </button>
        ) : paragraphs?.length === 0 ? (
          <p>No passages match.</p>
        ) : (
          <Markdown content={paragraphs?.join('\n\n') ?? text} />
        )}
      </div>
      <button
        className="workspace-action"
        disabled={!selection}
        onClick={() => ask('Explain this excerpt from the page in context.\n\n“' + selection + '”')}
      >
        <TextSelect size={16} />
        {selection ? 'Ask about selection' : 'Select text to ask about it'}
      </button>
    </aside>
  );
}
