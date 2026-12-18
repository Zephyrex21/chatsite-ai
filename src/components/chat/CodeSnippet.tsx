'use client';
import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

export function CodeSnippet({ language, code }: { language?: string | null; code: string }) {
  const [status, setStatus] = useState('Copy code');
  useEffect(() => {
    if (status === 'Copy code') return;
    const timer = setTimeout(() => setStatus('Copy code'), 2200);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <div className="answer-code">
      <div className="mb-2 flex items-center justify-between gap-3 text-xs text-(--clay-text-muted)">
        <span className="truncate">{language || 'Code'}</span>
        <button
          type="button"
          className="inline-flex shrink-0 items-center gap-1.5 py-2 hover:text-(--ui-link)"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              setStatus('Copied');
            } catch {
              setStatus('Copy failed');
            }
          }}
        >
          {status === 'Copied' ? <Check size={14} /> : <Copy size={14} />}
          <span aria-live="polite">{status}</span>
        </button>
      </div>
      <pre className="overflow-x-auto">
        <code>{code}</code>
      </pre>
    </div>
  );
}
