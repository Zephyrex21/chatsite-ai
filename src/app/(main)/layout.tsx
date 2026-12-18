import MainLayout from '@/components/layout/MainLayout';
import type { ReactNode } from 'react';
export const metadata = { robots: { index: false, follow: false } };
export default function WorkspaceTemplate({ children }: { children: ReactNode }) {
  return <MainLayout>{children}</MainLayout>;
}
