'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Link2, ShieldCheck } from 'lucide-react';
import { TextInput } from '@/components/ui/TextInput';
import { Button } from '@/components/ui/Button';
import { EXAMPLES, HeroIllustration } from './HeroIllustration';
import { withUserGeminiKeyHeader } from '@/lib/user-gemini-key';
import { withUserFirecrawlKeyHeader } from '@/lib/user-firecrawl-key';

export function Hero() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const [sample, setSample] = useState<(typeof EXAMPLES)[number]>(EXAMPLES[0]);

  useEffect(() => {
    function focusUrl(event: KeyboardEvent) {
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.defaultPrevented
      )
        return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input,textarea,[contenteditable]')
      )
        return;
      event.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener('keydown', focusUrl);
    return () => window.removeEventListener('keydown', focusUrl);
  }, []);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isLoading) return;
    setError(null);

    if (!url.trim()) {
      setError('Enter a URL to get started.');
      return;
    }

    const raw = url.trim();
    const address = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : 'https://' + raw;
    if (!URL.canParse(address) || !/^https?:\/\//i.test(address)) {
      setError('Enter a public website address, like example.com.');
      return;
    }
    setIsLoading(true);
    try {
      const response = await fetch('/api/chat/session', {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(
          withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
        ),
        body: JSON.stringify({ url: address }),
      });
      const data = await response.json().catch(() => null);

      if (!response.ok || typeof data?.sessionId !== 'string') {
        setError(
          typeof data?.error === 'string'
            ? data.error
            : 'ChatSite couldn’t start this chat. Try again in a moment.',
        );
        setIsLoading(false);
        return;
      }

      router.push(`/chat/${data.sessionId}`);
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
      setIsLoading(false);
    }
  }

  return (
    <section className="landing-hero" aria-labelledby="hero-heading">
      <div className="marketing-wrap landing-hero-grid">
        <div className="hero-copy">
          <h1 id="hero-heading" className="hero-heading">
            Chat with <span>any website.</span>
          </h1>
          <p className="hero-description">
            Turn a link into a conversation. Ask questions, compare pages, and check the sources
            behind each answer.
          </p>

          <form onSubmit={handleSubmit} className="hero-form" aria-busy={isLoading}>
            <div className="relative min-w-0 flex-1">
              <Link2
                className="pointer-events-none absolute top-4 left-3.5 size-5 text-(--clay-text-muted)"
                aria-hidden="true"
              />
              <TextInput
                ref={inputRef}
                label="Website URL"
                hideLabel
                type="text"
                aria-keyshortcuts="/"
                inputMode="url"
                autoComplete="url"
                placeholder="Paste a link or type a URL"
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError(null);
                }}
                error={error ?? undefined}
                disabled={isLoading}
                className="hero-url-input"
              />
            </div>
            <Button type="submit" isLoading={isLoading} className="hero-submit">
              {isLoading ? 'Reading page…' : 'Start chatting'}
              {!isLoading && <ArrowRight className="size-4" aria-hidden="true" />}
            </Button>
          </form>

          <div className="hero-examples">
            <span>Try a link</span>
            {EXAMPLES.map((example) => (
              <button
                key={example.url}
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setSample(example);
                  setUrl(example.url);
                  setError(null);
                  inputRef.current?.focus();
                }}
              >
                {example.label}
              </button>
            ))}
          </div>
          <p className="hero-guest-note" aria-live="polite">
            {!isLoading && <ShieldCheck size={15} aria-hidden="true" />}
            {isLoading
              ? 'Reading and indexing the page can take a moment.'
              : 'No account needed to start.'}
          </p>
        </div>

        <HeroIllustration key={sample.url} example={sample} />
      </div>
    </section>
  );
}
