import { ScanText } from 'lucide-react';
import { cx } from '@/lib/cx';
import { Markdown } from './Markdown';
import type { CitationSource } from './CitationBadge';

export interface ChatBubbleProps {
  role: 'user' | 'assistant';
  content: string;
  isStreaming?: boolean;
  sources?: CitationSource[];
}

export function ChatBubble({ role, content, isStreaming, sources }: ChatBubbleProps) {
  const isUser = role === 'user';

  return (
    <div
      className={cx(
        'flex w-full min-w-0 gap-2.5 sm:gap-3',
        isUser ? 'justify-end' : 'justify-start',
      )}
    >
      {!isUser && (
        <span className="feature-icon mt-1">
          <ScanText className="size-5" aria-hidden="true" />
        </span>
      )}
      <div
        className={cx(
          'max-w-[90%] min-w-0 rounded-(--clay-radius-lg) px-3.5 py-3 text-[15px] leading-relaxed [overflow-wrap:anywhere] sm:max-w-[86%] sm:px-5',
          isUser
            ? 'rounded-br-sm bg-(--clay-primary-tint) text-(--clay-text)'
            : 'rounded-tl-sm border border-(--ui-line) bg-(--clay-surface) text-(--clay-text)',
        )}
      >
        {isUser ? (
          // The user's own message is never markdown-rendered — it's
          // exactly what they typed, so pre-wrap is the correct (and
          // simplest, safest) way to preserve their line breaks.
          <span className="whitespace-pre-wrap">{content}</span>
        ) : (
          <Markdown content={content} sources={sources} />
        )}
        {isStreaming ? (
          <span
            className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-full bg-current align-middle"
            aria-hidden="true"
          />
        ) : null}
      </div>
    </div>
  );
}
