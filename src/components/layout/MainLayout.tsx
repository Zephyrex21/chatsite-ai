'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Header } from '@/components/layout/Header';
import { SessionSidebar } from '@/components/layout/SessionSidebar';

export default function MainLayout({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(264);
  const resize = (x: number) => setWidth(Math.min(380, Math.max(220, x)));
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = JSON.parse(localStorage.getItem('chatsite:layout') || 'null');
        if (Number.isFinite(saved?.width)) resize(saved.width);
        if (saved?.collapsed === true) setCollapsed(true);
      } catch {}
      setRestored(true);
    });
  }, []);
  useEffect(() => {
    if (!restored) return;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem('chatsite:layout', JSON.stringify({ width, collapsed }));
      } catch {}
    }, 180);
    return () => clearTimeout(timer);
  }, [width, collapsed, restored]);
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
      {!collapsed && (
        <div
          role="region"
          aria-label="History controls"
          id="desktop-history"
          style={{ width }}
          className="relative hidden shrink-0 border-r border-(--ui-line) bg-(--ui-sidebar) md:block"
        >
          <div className="sticky top-0 h-dvh">
            <SessionSidebar />
          </div>
          <div
            className="resize-history"
            role="separator"
            aria-label="Resize history"
            aria-orientation="vertical"
            aria-valuenow={width}
            aria-valuemin={220}
            aria-valuemax={380}
            tabIndex={0}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault();
                resize(width + (e.key === 'ArrowRight' ? 16 : -16));
              }
            }}
          />
        </div>
      )}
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
        <Header
          collapsed={collapsed}
          onCollapse={() => setCollapsed(!collapsed)}
          onToggleSidebar={toggleSidebar}
          sidebarOpen={isSidebarOpen}
        />
        {children}
      </div>
    </div>
  );
}
