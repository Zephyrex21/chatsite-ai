import { Globe2 } from 'lucide-react';
import { SiteIcon } from './SiteIcon';

export function SitePreviewCard({
  url,
  title,
  pending = false,
}: {
  url: string;
  title: string | null;
  pending?: boolean;
}) {
  const host = URL.canParse(url) ? new URL(url).hostname : url;
  return (
    <div className="site-banner">
      <div className="feature-icon" aria-hidden="true">
        {pending ? <Globe2 size={20} /> : <SiteIcon url={url} size={21} />}
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-extrabold" title={title || host}>
          {title || host}
        </p>
        <div className="flex items-center gap-2 text-xs text-(--clay-text-muted)">
          {!pending && (
            <span className="inline-flex shrink-0 items-center gap-1 text-(--clay-success)">
              <i className="size-1.5 rounded-full bg-current" />
              Ready
            </span>
          )}
          <span className="truncate" title={url}>
            {host}
          </span>
        </div>
      </div>
    </div>
  );
}
