'use client';

import { useRouter } from 'next/navigation';
import { useSession, signIn, signOut } from 'next-auth/react';
import { LogOut, Menu, Terminal, PanelLeft } from 'lucide-react';
import { Brand } from './Brand';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { Button } from '@/components/ui/Button';
import { ApiKeySettings } from '@/components/settings/ApiKeySettings';

export function Header({
  onToggleSidebar,
  collapsed,
  onCollapse,
  sidebarOpen,
}: {
  onToggleSidebar: () => void;
  collapsed: boolean;
  onCollapse: () => void;
  sidebarOpen: boolean;
}) {
  const { data: session, status } = useSession();
  const router = useRouter();

  return (
    <header className="workspace-header sticky top-0 z-20 flex min-h-16 w-full items-center justify-between gap-2 border-b border-(--ui-line) bg-(--clay-bg) px-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Toggle history sidebar"
          aria-expanded={sidebarOpen}
          aria-controls="mobile-chat-history"
          className="md:hidden"
          onClick={onToggleSidebar}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </Button>
        <Brand className="md:hidden" />
        <Button
          variant="ghost"
          size="icon"
          aria-label={collapsed ? 'Show history' : 'Hide history'}
          aria-expanded={!collapsed}
          onClick={onCollapse}
          className="hidden md:inline-flex"
        >
          <PanelLeft size={18} />
        </Button>
        {collapsed && <Brand className="hidden md:inline-flex" />}
        {!collapsed && (
          <span className="hidden text-sm font-bold md:block">
            Workspace <span className="ml-1 text-xs font-medium text-(--clay-text-muted)">3.0</span>
          </span>
        )}
      </div>

      <div className="flex min-w-0 items-center gap-1 sm:gap-2">
        {status === 'authenticated' ? (
          <>
            <span className="hidden max-w-40 truncate text-sm text-(--clay-text-muted) lg:inline">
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
