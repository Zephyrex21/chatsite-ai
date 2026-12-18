'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Globe2, RefreshCw } from 'lucide-react';
import { ChatComposer } from '@/components/chat/ChatComposer';
import { SitePreviewCard } from '@/components/chat/SitePreviewCard';
import { Button } from '@/components/ui/Button';
import { finishStart, pendingChat, startChat } from '@/lib/chat-start';

export default function OpeningChat() {
  const router = useRouter();
  const [url] = useState(() => pendingChat()?.url ?? '');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const job = pendingChat();
    if (!job) {
      router.replace('/');
      return;
    }
    let active = true;
    job.result.then((result) => {
      if (!active || pendingChat() !== job) return;
      if ('error' in result) {
        setError(result.error);
        return;
      }
      finishStart(job, result.chat);
      router.replace('/chat/' + encodeURIComponent(result.chat.sessionId));
    });
    return () => {
      active = false;
    };
  }, [router, attempt]);

  return (
    <main className="mx-auto flex w-full max-w-4xl min-w-0 flex-1 flex-col gap-6 px-4 pt-6 pb-9 sm:px-7 sm:pt-8">
      {url && (
        <SitePreviewCard title={error ? 'Page unavailable' : 'Preparing your chat'} url={url} />
      )}
      <div className="my-auto flex flex-col items-center gap-3 py-10 text-center">
        <div className="feature-icon relative mb-2">
          <Globe2 className="size-6" aria-hidden="true" />
          {!error && (
            <span
              className="absolute -inset-2 animate-spin rounded-full border-2 border-transparent border-t-(--clay-primary)"
              aria-hidden="true"
            />
          )}
        </div>
        {error ? (
          <>
            <h1 className="text-2xl font-bold tracking-tight">Couldn’t open this page</h1>
            <p role="alert" className="max-w-md text-sm wrap-anywhere text-(--clay-text-muted)">
              {error}
            </p>
            <Button
              onClick={() => {
                startChat(url);
                setError('');
                setAttempt((n) => n + 1);
              }}
            >
              <RefreshCw size={16} aria-hidden="true" /> Try again
            </Button>
          </>
        ) : (
          <div role="status">
            <h1 className="text-2xl font-bold tracking-tight">Reading the page…</h1>
            <p className="mt-2 text-sm text-(--clay-text-muted)">
              You can ask your first question as soon as the page is ready.
            </p>
          </div>
        )}
        <Link
          href="/"
          replace
          onClick={() => {
            const job = pendingChat();
            if (job) finishStart(job);
          }}
          className="p-2 text-sm font-medium text-(--ui-link) hover:underline"
        >
          {error ? 'Try another link' : 'Cancel'}
        </Link>
      </div>
      <div>
        <ChatComposer disabled onSend={() => {}} />
      </div>
    </main>
  );
}
