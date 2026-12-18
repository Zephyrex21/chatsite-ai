import type { Metadata } from 'next';
import { Analytics } from '@vercel/analytics/next';
import { SpeedInsights } from '@vercel/speed-insights/next';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'ChatSite — Chat With Any Website',
  metadataBase: new URL('https://chatsite-ai-indol.vercel.app'),
  description:
    'Ask questions about public websites, compare pages and read cited passages alongside streaming answers. Start a free guest chat.',
  openGraph: {
    type: 'website',
    siteName: 'ChatSite',
    title: 'ChatSite — Chat with any website',
    description: 'Read sources and compare pages alongside your conversation.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ChatSite — Chat with any website',
    description: 'Turn a public web page into a conversation with citations.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col bg-(--clay-bg) font-sans">
        <Providers>{children}</Providers>
        {/* Both are no-ops in local dev and only actually report data once
            deployed on Vercel — safe to include unconditionally. */}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
