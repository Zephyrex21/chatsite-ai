'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { SitePreviewCard } from '@/components/chat/SitePreviewCard';
import { ChatBubble } from '@/components/chat/ChatBubble';
import type { CitationSource } from '@/components/chat/CitationBadge';
import { CitationPanelProvider } from '@/components/chat/CitationPanel';
import { Skeleton } from '@/components/ui/Skeleton';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  sources?: CitationSource[];
}

interface SharedData {
  site: { url: string; title: string | null };
  messages: Message[];
}

export default function SharedChatPage() {
  const params = useParams<{ slug: string }>();
  const [data, setData] = useState<SharedData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/share/${params.slug}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? 'This shared conversation was not found.');
        return json;
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [params.slug]);

  return (
    <CitationPanelProvider>
      <main className="mx-auto flex w-full max-w-4xl min-w-0 flex-1 flex-col gap-6 px-4 pt-6 pb-8 sm:px-7 sm:pt-8">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Shared conversation</h1>
          <p className="mt-1.5 text-sm text-(--clay-text-muted)">Read-only chat</p>
        </div>

        {error ? (
          <p role="alert" className="mt-10 text-center text-(--clay-danger)">
            {error}
          </p>
        ) : data ? (
          <SitePreviewCard url={data.site.url} title={data.site.title} />
        ) : (
          <div className="flex items-center gap-4 rounded-(--clay-radius-lg) bg-(--clay-surface) p-4 shadow-[var(--clay-shadow-out)]">
            <Skeleton className="h-11 w-11 shrink-0 rounded-(--clay-radius-sm)" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          </div>
        )}

        {data ? (
          <div className="flex flex-1 flex-col gap-4 py-2">
            {data.messages.map((message, index) => (
              <ChatBubble
                key={index}
                role={message.role}
                content={message.content}
                sources={message.sources}
              />
            ))}
          </div>
        ) : null}

        <div className="sticky bottom-4 flex justify-center">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-(--clay-radius-sm) bg-(--clay-primary) px-4 text-sm font-bold text-white hover:bg-(--clay-primary-dark)"
          >
            Start your own conversation
          </Link>
        </div>
      </main>
    </CitationPanelProvider>
  );
}
