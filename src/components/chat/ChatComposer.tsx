'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Square, ArrowUp, List, Lightbulb, MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cx } from '@/lib/cx';

const PROMPTS = [
  {
    icon: List,
    label: 'Summarize',
    question: 'Summarize this page in five concise bullet points.',
  },
  {
    icon: Lightbulb,
    label: 'Explain simply',
    question: 'Explain the main idea in plain language, with an example.',
  },
  {
    icon: MessagesSquare,
    label: 'Quiz me',
    question: 'Ask me one question about this page. Wait for my answer before giving feedback.',
  },
];

interface ChatComposerProps {
  onSend: (message: string) => void;
  disabled?: boolean;
  onStop?: () => void;
  draftId?: string;
  onSources?: () => void;
}

export function ChatComposer({ onSend, disabled, onStop, draftId, onSources }: ChatComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState('');

  useEffect(() => {
    if (!draftId) return;
    const key = 'chatsite:draft:' + draftId;
    function fill(e: Event) {
      const draft = (e as CustomEvent<string>).detail.slice(0, 4000);
      setValue(draft);
      try {
        sessionStorage.setItem(key, draft);
      } catch {}
      input.current?.focus();
    }
    window.addEventListener('chat-draft', fill);
    let active = true;
    queueMicrotask(() => {
      if (active)
        try {
          setValue(sessionStorage.getItem(key) ?? '');
        } catch {}
    });
    return () => {
      active = false;
      window.removeEventListener('chat-draft', fill);
    };
  }, [draftId]);
  useEffect(() => {
    if (input.current) {
      input.current.style.height = 'auto';
      input.current.style.height = Math.min(160, input.current.scrollHeight) + 'px';
    }
  }, [value]);
  function change(v: string) {
    setValue(v);
    if (draftId)
      try {
        const key = 'chatsite:draft:' + draftId;
        if (v) sessionStorage.setItem(key, v);
        else sessionStorage.removeItem(key);
      } catch {}
  }
  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    if (trimmed === '/sources' && onSources) {
      change('');
      onSources();
      return;
    }
    const commands: Record<string, string> = {
      '/summarize': PROMPTS[0]!.question,
      '/quiz': PROMPTS[2]!.question,
      '/explain': PROMPTS[1]!.question,
      '/compare': 'Compare the linked pages in a table and cite each difference.',
      '/report':
        'Write a concise research report with key findings, disagreements, limitations and numbered citations.',
    };
    onSend(Object.hasOwn(commands, trimmed) ? commands[trimmed]! : trimmed);
    change('');
  }

  return (
    <>
      <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Quick prompts">
        {PROMPTS.map(({ icon: Icon, label, question }) => (
          <button
            key={label}
            type="button"
            disabled={disabled || Boolean(value.trim())}
            onClick={() => {
              change(question);
              input.current?.focus();
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-(--ui-line) bg-(--clay-surface) px-2.5 py-2 text-xs font-medium text-(--clay-text-muted) hover:text-(--ui-link) disabled:opacity-50"
          >
            <Icon size={13} className="hidden sm:block" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <form
        onSubmit={handleSubmit}
        className="flex w-full items-end gap-2 rounded-(--clay-radius-lg) border border-(--ui-line) bg-(--clay-surface) p-2 shadow-[var(--clay-shadow-out-sm)] focus-within:border-(--ui-focus)"
      >
        <label htmlFor="chat-composer-input" className="sr-only">
          Ask a question about this page
        </label>
        <textarea
          id="chat-composer-input"
          ref={input}
          value={value}
          onChange={(e) => change(e.target.value)}
          maxLength={4000}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          placeholder="Ask a question about this page…"
          rows={1}
          disabled={disabled}
          className={cx(
            'max-h-40 min-h-10 min-w-0 flex-1 resize-none rounded-(--clay-radius-sm) bg-transparent px-3 py-2 text-base placeholder:text-(--clay-text-muted)',
            'disabled:opacity-60',
          )}
        />
        {onStop ? (
          <Button
            key="stop"
            type="button"
            size="icon"
            aria-label="Stop generating"
            title="Stop generating"
            onClick={onStop}
          >
            <Square className="size-4 fill-current" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            key="send"
            type="submit"
            size="icon"
            disabled={disabled || value.trim().length === 0}
            aria-label="Send message"
          >
            <ArrowUp className="h-5 w-5" aria-hidden="true" />
          </Button>
        )}
      </form>
      {value.length >= 3500 && (
        <p role="status" className="mt-1 text-right text-xs text-(--clay-text-muted)">
          {4000 - value.length} {value.length === 3999 ? 'character' : 'characters'} remaining
        </p>
      )}
    </>
  );
}
