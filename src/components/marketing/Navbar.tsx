'use client';

import { useSession, signIn, signOut } from 'next-auth/react';
import { ArrowUpRight, LogOut } from 'lucide-react';
import { Brand } from '@/components/layout/Brand';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { Button } from '@/components/ui/Button';
import { ApiKeySettings } from '@/components/settings/ApiKeySettings';

export function Navbar() {
  const { data: session, status } = useSession();

  return (
    <header className="marketing-nav">
      <div className="marketing-wrap marketing-nav-inner">
        <Brand />
        <nav aria-label="Main navigation" className="marketing-nav-links">
          <a href="#how-it-works">How it works</a>
          <a href="#features">Features</a>
          <a href="#faq">FAQ</a>
          <a
            href="https://github.com/Zephyrex21/chatsite-ai"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub <ArrowUpRight className="size-3" aria-hidden="true" />
          </a>
        </nav>

        <div className="flex items-center gap-1 sm:gap-2">
          <ApiKeySettings />
          <ThemeToggle />
          {status === 'authenticated' ? (
            <>
              <span className="hidden max-w-32 truncate text-sm text-(--clay-text-muted) lg:block">
                {session.user?.name ?? session.user?.email}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Sign out"
                onClick={() => signOut({ callbackUrl: '/' })}
              >
                <LogOut className="size-4" aria-hidden="true" />
              </Button>
            </>
          ) : status === 'unauthenticated' ? (
            <Button
              variant="secondary"
              onClick={() => signIn()}
              className="sign-in-button shrink-0"
            >
              Sign in
            </Button>
          ) : (
            <div className="h-10 w-[62px] sm:w-[76px]" aria-hidden="true" />
          )}
        </div>
      </div>
    </header>
  );
}
