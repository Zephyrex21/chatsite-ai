'use client';
import { useRef, useEffect } from 'react';
import { X } from 'lucide-react';

export function ShortcutHelp() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    function show() {
      dialog.current?.showModal();
    }
    function shortcut(e: KeyboardEvent) {
      if (
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable]'))
      )
        return;
      if (e.key === '?') {
        e.preventDefault();
        show();
      }
      if (e.key === '/') {
        const input = document.querySelector<HTMLTextAreaElement>('#chat-composer-input');
        if (input && !input.disabled) {
          e.preventDefault();
          input.focus();
        }
      }
    }
    window.addEventListener('keydown', shortcut);
    window.addEventListener('show-shortcuts', show);
    return () => {
      window.removeEventListener('keydown', shortcut);
      window.removeEventListener('show-shortcuts', show);
    };
  }, []);
  return (
    <dialog ref={dialog} aria-label="Keyboard shortcuts" className="shortcut-help">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Keyboard shortcuts</h2>
        <button
          type="button"
          aria-label="Close shortcuts"
          onClick={() => dialog.current?.close()}
          className="workspace-action"
        >
          <X size={16} />
        </button>
      </div>
      {[
        ['/', 'Focus the URL or question field'],
        ['R', 'Toggle website Reader'],
        ['S', 'View conversation sources'],
        ['F', 'Find messages in this chat'],
        ['Enter', 'Start a chat or send a question'],
        ['Shift + Enter', 'Add a line to your question'],
        ['/sources', 'Open sources without sending a question'],
        ['/report', 'Write a sourced report'],
        ['/compare', 'Compare linked pages'],
        ['/explain', 'Explain the main idea'],
        ['/quiz', 'Test your understanding'],
        ['/summarize', 'Summarize the page'],
        ['?', 'Show shortcuts'],
        ['Esc', 'Close a dialog'],
      ].map(([key, label]) => (
        <p key={key}>
          {label}
          <kbd>{key}</kbd>
        </p>
      ))}
    </dialog>
  );
}
export function HelpButton() {
  return (
    <button
      type="button"
      className="text-sm text-(--clay-text-muted) hover:text-(--ui-link)"
      onClick={() => window.dispatchEvent(new Event('show-shortcuts'))}
    >
      Shortcuts <kbd>?</kbd>
    </button>
  );
}
