'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ArrowUpRight, Link2 } from 'lucide-react';
import { TextInput } from '@/components/ui/TextInput';
import { Button } from '@/components/ui/Button';
import { HeroIllustration } from './HeroIllustration';
import { withUserGeminiKeyHeader } from '@/lib/user-gemini-key';
import { withUserFirecrawlKeyHeader } from '@/lib/user-firecrawl-key';

const EXAMPLES = [
  {
    label: 'MDN CSS Grid',
    url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout',
  },
  { label: 'Example Domain', url: 'https://example.com' },
];

export function Hero() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isLoading) return;
    setError(null);

    if (!url.trim()) {
      setError('Enter a URL to get started.');
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch('/api/chat/session', {
        method: 'POST',
        headers: withUserFirecrawlKeyHeader(
          withUserGeminiKeyHeader({ 'Content-Type': 'application/json' }),
        ),
        body: JSON.stringify({ url: url.trim() }),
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
        <div>
          <p className="hero-kicker">
            <span aria-hidden="true" /> URL-TO-CHAT WORKSPACE
          </p>
          <h1 id="hero-heading" className="hero-heading">
            Chat with <br className="hidden xl:block" />
            <span>any website.</span>
          </h1>
          <p className="hero-description">
            Paste a link and ask a question. Get answers grounded in the page, with sources you can
            check.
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
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="Paste a website URL"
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
                  setUrl(example.url);
                  setError(null);
                  inputRef.current?.focus();
                }}
              >
                {example.label}
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </button>
            ))}
          </div>
          <p className="hero-guest-note" aria-live="polite">
            {isLoading
              ? 'Reading and indexing the page can take a moment.'
              : 'No account needed to start.'}
          </p>
        </div>

        <HeroIllustration />
      </div>
    </section>
  );
}
