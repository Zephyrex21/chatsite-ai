import Link from 'next/link';
import { ScanText } from 'lucide-react';
import { cx } from '@/lib/cx';

export function Brand({ className }: { className?: string }) {
  return (
    <Link href="/" className={cx('brand inline-flex', className)}>
      <span className="brand-mark">
        <ScanText className="size-[18px]" aria-hidden="true" />
      </span>
      ChatSite
    </Link>
  );
}
