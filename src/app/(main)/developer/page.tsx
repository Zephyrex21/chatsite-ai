'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useSession, signIn } from 'next-auth/react';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';

interface ApiKeySummary {
  id: string;
  label: string;
  keyPreview: string;
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export default function DeveloperPage() {
  const { status } = useSession();
  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [newPlaintextKey, setNewPlaintextKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (status !== 'authenticated') return;
    fetch('/api/developer/keys')
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Could not load your API keys.');
        return data.keys as ApiKeySummary[];
      })
      .then(setKeys)
      .catch((err) => setError(err.message));
  }, [status]);

  async function handleCreateKey(event: FormEvent) {
    event.preventDefault();
    const trimmed = label.trim();
    if (!trimmed) return;

    setIsCreating(true);
    setError(null);
    try {
      const response = await fetch('/api/developer/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: trimmed }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? 'Could not create an API key.');
        return;
      }
      setKeys((prev) => (prev ? [data.key, ...prev] : [data.key]));
      setNewPlaintextKey(data.plaintext);
      setLabel('');
    } catch {
      setError('Could not reach the server. Check your connection.');
    } finally {
      setIsCreating(false);
    }
  }

  async function handleRevoke(keyId: string) {
    try {
      const response = await fetch(`/api/developer/keys/${keyId}`, { method: 'DELETE' });
      if (response.ok || response.status === 404) {
        setKeys((prev) =>
          prev ? prev.map((k) => (k.id === keyId ? { ...k, isActive: false } : k)) : prev,
        );
      }
    } catch {
      setError('Could not reach the server. Check your connection.');
    }
  }

  function handleCopyKey() {
    if (!newPlaintextKey) return;
    navigator.clipboard.writeText(newPlaintextKey).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  if (status === 'unauthenticated') {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center">
        <h1 className="font-display text-2xl font-semibold text-(--clay-text)">Developer API</h1>
        <p className="text-(--clay-text-muted)">Sign in to create and manage API keys.</p>
        <Button variant="secondary" onClick={() => signIn()}>
          Sign in
        </Button>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-12">
      <h1 className="font-display text-2xl font-semibold text-(--clay-text)">Developer API</h1>
      <p className="mt-1 text-sm text-(--clay-text-muted)">
        Drive ChatSite&apos;s scrape-and-chat pipeline from your own code — every session created
        through the API shows up in your own chat history too, exactly as if you&apos;d created it
        here.
      </p>

      <Card variant="raised" className="mt-6 flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-(--clay-text)">Quick start</h2>
        <pre className="overflow-x-auto rounded-(--clay-radius-sm) bg-black/80 p-3 text-[11px] leading-relaxed text-white">
          <code>{`curl -X POST ${typeof window !== 'undefined' ? window.location.origin : ''}/api/v1/sessions \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "https://example.com"}'

curl -X POST ${typeof window !== 'undefined' ? window.location.origin : ''}/api/v1/sessions/SESSION_ID/messages \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"question": "What is this page about?"}'`}</code>
        </pre>
        <p className="text-xs text-(--clay-text-muted)">
          The second call streams back plain text, same as the web app. GET/DELETE{' '}
          <code>/api/v1/sessions/SESSION_ID</code> fetch or delete a session.
        </p>
      </Card>

      {newPlaintextKey ? (
        <Card
          variant="raised"
          className="mt-6 flex flex-col gap-2 border-2 border-(--clay-primary)"
        >
          <p className="text-sm font-semibold text-(--clay-text)">
            Copy this key now — you won&apos;t be able to see it again.
          </p>
          <div className="flex items-center gap-2">
            <code className="flex-1 overflow-x-auto rounded-(--clay-radius-sm) bg-black/5 p-2 text-xs dark:bg-white/5">
              {newPlaintextKey}
            </code>
            <Button variant="secondary" onClick={handleCopyKey}>
              {copied ? 'Copied!' : 'Copy'}
            </Button>
          </div>
          <button
            type="button"
            onClick={() => setNewPlaintextKey(null)}
            className="self-start text-xs text-(--clay-text-muted) hover:underline"
          >
            Dismiss
          </button>
        </Card>
      ) : null}

      <form onSubmit={handleCreateKey} className="mt-6 flex items-center gap-2">
        <input
          type="text"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          placeholder='Key label (e.g. "My bot")'
          required
          className="min-w-0 flex-1 rounded-(--clay-radius-sm) bg-(--clay-surface) px-3 py-2 text-sm text-(--clay-text) shadow-[var(--clay-shadow-in)] focus:outline-none"
        />
        <Button type="submit" isLoading={isCreating}>
          Create key
        </Button>
      </form>

      {error ? (
        <p role="alert" className="mt-4 text-(--clay-danger)">
          {error}
        </p>
      ) : null}

      <div className="mt-6 flex flex-col gap-2">
        {keys === null ? (
          <>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </>
        ) : keys.length === 0 ? (
          <p className="text-sm text-(--clay-text-muted)">No API keys yet.</p>
        ) : (
          keys.map((key) => (
            <Card key={key.id} variant="raised" className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-(--clay-text)">{key.label}</p>
                <p className="text-xs text-(--clay-text-muted)">
                  {'••••'}
                  {key.keyPreview} · Created {new Date(key.createdAt).toLocaleDateString()}
                  {key.lastUsedAt
                    ? ` · Last used ${new Date(key.lastUsedAt).toLocaleDateString()}`
                    : ' · Never used'}
                  {!key.isActive ? ' · Revoked' : ''}
                </p>
              </div>
              {key.isActive ? (
                <button
                  type="button"
                  onClick={() => handleRevoke(key.id)}
                  className="shrink-0 text-xs font-medium text-(--clay-danger) hover:underline"
                >
                  Revoke
                </button>
              ) : null}
            </Card>
          ))
        )}
      </div>
    </main>
  );
}
