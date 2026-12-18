import { HelpButton } from '@/components/layout/ShortcutHelp';
import { ArrowUpRight } from 'lucide-react';
import { Brand } from '@/components/layout/Brand';

export function Footer() {
  return (
    <footer className="marketing-footer">
      <div className="marketing-wrap flex flex-wrap items-center justify-between gap-5 py-7">
        <div className="flex items-center gap-2">
          <Brand />
          <span className="text-xs text-(--clay-text-muted)">3.0</span>
        </div>
        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm"
        >
          <a href="#how-it-works">How it works</a>
          <a href="#features">Features</a>
          <a href="/privacy">Privacy</a>
          <HelpButton />
          <a
            href="https://github.com/Zephyrex21/chatsite-ai"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1"
          >
            GitHub <ArrowUpRight className="size-3" aria-hidden="true" />
          </a>
        </nav>
      </div>
    </footer>
  );
}
