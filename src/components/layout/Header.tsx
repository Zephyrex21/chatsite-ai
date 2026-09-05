'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession, signIn, signOut } from 'next-auth/react';
import { LogOut, Menu, Terminal } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { Button } from '@/components/ui/Button';
import { ApiKeySettings } from '@/components/settings/ApiKeySettings';

export function Header({ onToggleSidebar }: { onToggleSidebar?: () => void }) {
  const { data: session, status } = useSession();
  const router = useRouter();

  return (
    <header className="flex w-full items-center justify-between px-6 py-5 sm:px-10">
      <div className="flex items-center gap-3">
        {onToggleSidebar ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle history sidebar"
            className="md:hidden"
            onClick={onToggleSidebar}
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </Button>
        ) : null}
        <Link
          href="/"
          className="font-display text-xl font-semibold tracking-tight text-(--clay-text)"
        >
          ChatSite
        </Link>
      </div>

      <div className="flex items-center gap-3">
        {status === 'authenticated' ? (
          <>
            <span className="hidden text-sm text-(--clay-text-muted) sm:inline">
              {session.user?.name ?? session.user?.email}
            </span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Developer API"
              onClick={() => router.push('/developer')}
            >
              <Terminal className="h-5 w-5" aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Sign out"
              onClick={() => signOut({ callbackUrl: '/' })}
            >
              <LogOut className="h-5 w-5" aria-hidden="true" />
            </Button>
          </>
        ) : status === 'unauthenticated' ? (
          <Button variant="secondary" size="md" onClick={() => signIn()}>
            Sign in
          </Button>
        ) : (
          // status === 'loading' — reserve the space so nothing jumps
          <div className="h-11 w-20" aria-hidden="true" />
        )}
        <ApiKeySettings />
        <ThemeToggle />
      </div>
    </header>
  );
}
