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
  excerpt,
}: {
  sessionId: string;
  pages: Page[];
  close: () => void;
  ask: (value: string) => void;
  excerpt: { siteUrl: string; snippet: string } | null;
}) {
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      pages.findIndex((p) => p.url === excerpt?.siteUrl),
    ),
  );
  const [focusExcerpt, setFocusExcerpt] = useState(!!excerpt);
  const mark = useRef<HTMLElement>(null);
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
  useEffect(() => {
    if (focusExcerpt && text) mark.current?.scrollIntoView({ block: 'center' });
  }, [focusExcerpt, text]);
  const flat = focusExcerpt && text ? text.replace(/\s+/g, ' ') : '';
  const needle = excerpt?.snippet.replace(/\s+/g, ' ').trim() ?? '';
  const match = needle ? flat.indexOf(needle) : -1;
  const filter = query.trim().toLowerCase();
  const paragraphs = filter
    ? text?.split(/\n\s*\n/).filter((p) => p.toLowerCase().includes(filter))
    : undefined;
  useEffect(() => {
    const root = body.current;
    if (!root || !filter || !text || !CSS.highlights || typeof Highlight === 'undefined') return;
    const ranges: Range[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n && ranges.length < 500; n = walk.nextNode()) {
      const value = n.textContent ?? '';
      const lower = value.toLowerCase();
      if (value.length !== lower.length) continue;
      for (
        let offset = lower.indexOf(filter);
        offset >= 0 && ranges.length < 500;
        offset = lower.indexOf(filter, offset + filter.length)
      ) {
        const r = new Range();
        r.setStart(n, offset);
        r.setEnd(n, offset + filter.length);
        ranges.push(r);
      }
    }
    CSS.highlights.set('reader-match', new Highlight(...ranges));
    root.scrollTop = 0;
    return () => {
      CSS.highlights.delete('reader-match');
    };
  }, [text, filter]);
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
          setFocusExcerpt(false);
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
            setFocusExcerpt(false);
            setQuery(e.target.value);
            setSelection('');
          }}
        />
      </label>
      {focusExcerpt && text && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span>{match < 0 ? 'This passage has changed or is unavailable.' : 'Cited passage'}</span>
          <button className="workspace-action" onClick={() => setFocusExcerpt(false)}>
            Full page
          </button>
        </div>
      )}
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
        ) : focusExcerpt && match >= 0 ? (
          <div>
            <Markdown content={flat.slice(0, match).slice(-420)} />
            <mark className="block rounded-lg bg-amber-200 p-3 text-slate-950" ref={mark}>
              {flat.slice(match, match + needle.length)}
            </mark>
            <Markdown content={flat.slice(match + needle.length, match + needle.length + 420)} />
          </div>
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
