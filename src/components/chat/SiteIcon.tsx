'use client';

import { useState } from 'react';
import { Globe2 } from 'lucide-react';

export function SiteIcon({ url, size = 18 }: { url: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const icon =
    URL.canParse(url) && url.startsWith('https://') ? new URL('/favicon.ico', url).href : null;
  if (!icon || failed) return <Globe2 size={size} aria-hidden="true" />;
  // Fetch directly from the site's origin, without a third-party favicon service.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      width={size}
      height={size}
      style={{ width: size, height: size }}
      src={icon}
      alt=""
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
