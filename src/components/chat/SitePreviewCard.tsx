import { Globe } from 'lucide-react';
import { Card } from '@/components/ui/Card';

interface SitePreviewCardProps {
  url: string;
  title: string | null;
}

export function SitePreviewCard({ url, title }: SitePreviewCardProps) {
  let hostname = url;
  try {
    hostname = new URL(url).hostname;
  } catch {
    // fall back to showing the raw url string if it's somehow not parseable
  }

  return (
    <Card variant="raised" className="flex min-w-0 items-center gap-3 p-3.5">
      <div className="feature-icon" aria-hidden="true">
        <Globe className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-extrabold text-(--clay-text)">{title ?? hostname}</p>
        <p className="truncate text-sm text-(--clay-text-muted)" title={url}>
          {hostname}
        </p>
      </div>
    </Card>
  );
}
