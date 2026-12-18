'use client';

import { ThemeProvider } from 'next-themes';
import { ShortcutHelp } from '@/components/layout/ShortcutHelp';
import { SessionProvider } from 'next-auth/react';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
        {children}
        <ShortcutHelp />
      </ThemeProvider>
    </SessionProvider>
  );
}
