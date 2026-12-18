'use client';

import { useEffect, useRef, useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { TextInput } from '@/components/ui/TextInput';
import { cx } from '@/lib/cx';
import {
  getUserGeminiApiKey,
  setUserGeminiApiKey,
  clearUserGeminiApiKey,
} from '@/lib/user-gemini-key';
import {
  getUserFirecrawlApiKey,
  setUserFirecrawlApiKey,
  clearUserFirecrawlApiKey,
} from '@/lib/user-firecrawl-key';

/**
 * "Bring your own API key" control, covering both providers this app
 * calls out to: Gemini (chat/embeddings) and Firecrawl (scraping). One
 * popover for both rather than two separate ones — from the user's
 * point of view "use my own keys instead of the shared ones" is a
 * single mental action, even though the two keys are read/written
 * completely independently (src/lib/user-gemini-key.ts and
 * src/lib/user-firecrawl-key.ts) and either can be set without the
 * other. Deliberately a small hand-built popover rather than pulling in
 * a dialog/popover library — this is the only place in the app that
 * needs one, and the accessibility surface (Escape to close,
 * click-outside to close) is small enough to own directly rather than
 * take on a new dependency for.
 *
 * Neither key is ever sent anywhere by this component itself — each is
 * attached per-request from the chat page / Hero via that key's own
 * header helper.
 */
export function ApiKeySettings() {
  const [isOpen, setIsOpen] = useState(false);
  const [geminiValue, setGeminiValue] = useState('');
  const [hasStoredGeminiKey, setHasStoredGeminiKey] = useState(false);
  const [firecrawlValue, setFirecrawlValue] = useState('');
  const [hasStoredFirecrawlKey, setHasStoredFirecrawlKey] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);
  const [remember, setRemember] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Same pattern as ThemeToggle: reading localStorage can only happen
  // client-side, so this is an intentional one-time post-mount sync
  // rather than something to restructure around the lint rule.
  useEffect(() => {
    const existingGemini = getUserGeminiApiKey();
    const existingFirecrawl = getUserFirecrawlApiKey();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGeminiValue(existingGemini ?? '');
    setHasStoredGeminiKey(existingGemini !== null);
    setFirecrawlValue(existingFirecrawl ?? '');
    setHasStoredFirecrawlKey(existingFirecrawl !== null);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsOpen(false);
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const hasAnyStoredKey = hasStoredGeminiKey || hasStoredFirecrawlKey;

  function updateKeys(action: () => void) {
    setStorageError(false);
    try {
      action();
    } catch {
      setStorageError(true);
      setSavedJustNow(false);
    }
  }
  function handleSave() {
    const trimmedGemini = geminiValue.trim();
    if (trimmedGemini.length === 0) {
      clearUserGeminiApiKey();
      setHasStoredGeminiKey(false);
    } else {
      setUserGeminiApiKey(trimmedGemini, remember);
      setHasStoredGeminiKey(true);
    }

    const trimmedFirecrawl = firecrawlValue.trim();
    if (trimmedFirecrawl.length === 0) {
      clearUserFirecrawlApiKey();
      setHasStoredFirecrawlKey(false);
    } else {
      setUserFirecrawlApiKey(trimmedFirecrawl, remember);
      setHasStoredFirecrawlKey(true);
    }

    setSavedJustNow(true);
    setTimeout(() => setSavedJustNow(false), 2000);
  }

  function handleClearGemini() {
    clearUserGeminiApiKey();
    setGeminiValue('');
    setHasStoredGeminiKey(false);
  }

  function handleClearFirecrawl() {
    clearUserFirecrawlApiKey();
    setFirecrawlValue('');
    setHasStoredFirecrawlKey(false);
  }

  return (
    <div className="relative" ref={panelRef}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={
          hasAnyStoredKey ? 'Your API keys are set — manage them' : 'Use your own API keys'
        }
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className="relative"
      >
        <KeyRound className="h-5 w-5" aria-hidden="true" />
        {hasAnyStoredKey ? (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-(--clay-success)"
          />
        ) : null}
      </Button>

      {isOpen ? (
        <div
          role="dialog"
          aria-label="Bring your own API keys"
          className={cx(
            'api-key-panel absolute top-full right-0 z-30 mt-2 w-80 rounded-(--clay-radius-lg) bg-(--clay-surface) p-5',
            'shadow-[var(--clay-shadow-out)]',
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-(--clay-text)">
              Use your own keys
            </h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setIsOpen(false)}
              className="text-(--clay-text-muted) transition-colors hover:text-(--clay-text)"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <p className="mt-2 text-sm text-(--clay-text-muted)">
            Saving keeps keys in this tab by default. ChatSite sends them to its server for provider
            requests.
          </p>

          <div className="mt-4">
            <TextInput
              label="Gemini API key"
              type="password"
              placeholder="AIzaSy…"
              value={geminiValue}
              onChange={(e) => setGeminiValue(e.target.value)}
              autoComplete="off"
            />
            <div className="mt-1 flex items-center justify-between">
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-(--ui-link) underline underline-offset-2"
              >
                Get a free key from Google AI Studio
              </a>
              {hasStoredGeminiKey ? (
                <button
                  type="button"
                  onClick={() => updateKeys(handleClearGemini)}
                  className="text-xs text-(--clay-text-muted) hover:underline"
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>

          <div className="mt-4">
            <TextInput
              label="Firecrawl API key"
              type="password"
              placeholder="fc-…"
              value={firecrawlValue}
              onChange={(e) => setFirecrawlValue(e.target.value)}
              autoComplete="off"
            />
            <div className="mt-1 flex items-center justify-between">
              <a
                href="https://www.firecrawl.dev/app/api-keys"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-(--ui-link) underline underline-offset-2"
              >
                Get a key from Firecrawl
              </a>
              {hasStoredFirecrawlKey ? (
                <button
                  type="button"
                  onClick={() => updateKeys(handleClearFirecrawl)}
                  className="text-xs text-(--clay-text-muted) hover:underline"
                >
                  Clear
                </button>
              ) : null}
            </div>
          </div>

          <div className="mt-4">
            <label className="mb-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />{' '}
              Remember keys on this device
            </label>
            {remember && (
              <p className="mb-2 text-xs">
                Stored in browser storage until cleared. Avoid on shared devices.
              </p>
            )}
            {storageError && (
              <p role="alert">Browser storage is unavailable. Check your settings and try again.</p>
            )}
            <Button size="md" onClick={() => updateKeys(handleSave)} className="w-full">
              {savedJustNow ? 'Saved' : 'Save'}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
