'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Header } from '@/components/layout/Header';
import { SessionSidebar } from '@/components/layout/SessionSidebar';

export default function MainLayout({ children }: { children: ReactNode }) {
  const sidebar = useRef<HTMLDialogElement>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  function closeSidebar() {
    sidebar.current?.close();
  }

  function toggleSidebar() {
    if (sidebar.current?.open) {
      closeSidebar();
      return;
    }
    sidebar.current?.showModal();
    setIsSidebarOpen(true);
  }

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)');
    function closeOnDesktop() {
      if (desktop.matches) sidebar.current?.close();
    }
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  return (
    <div className="flex min-h-full flex-1">
      <div className="hidden w-64 shrink-0 border-r border-(--ui-line) bg-(--ui-sidebar) md:block">
        <div className="sticky top-0 h-dvh">
          <SessionSidebar />
        </div>
      </div>

      <dialog
        ref={sidebar}
        id="mobile-chat-history"
        aria-label="Chat history"
        onClose={() => setIsSidebarOpen(false)}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-(--ui-sidebar) text-(--clay-text) backdrop:bg-black/45"
      >
        {isSidebarOpen && <SessionSidebar onNavigate={closeSidebar} onClose={closeSidebar} />}
      </dialog>

      <div className="flex min-h-full min-w-0 flex-1 flex-col">
        <Header onToggleSidebar={toggleSidebar} sidebarOpen={isSidebarOpen} />
        {children}
      </div>
    </div>
  );
}
