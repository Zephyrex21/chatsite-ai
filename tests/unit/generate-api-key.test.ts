import { describe, it, expect } from 'vitest';
import { generateApiKey, hashApiKey } from '@/lib/api-keys/generate';

describe('generateApiKey', () => {
  it('produces a plaintext key prefixed with cs_live_', () => {
    const { plaintext } = generateApiKey();
    expect(plaintext.startsWith('cs_live_')).toBe(true);
  });

  it('produces a keyHash matching hashApiKey(plaintext)', () => {
    const { plaintext, keyHash } = generateApiKey();
    expect(keyHash).toBe(hashApiKey(plaintext));
  });

  it('produces a keyPreview that is a suffix of the plaintext', () => {
    const { plaintext, keyPreview } = generateApiKey();
    expect(plaintext.endsWith(keyPreview)).toBe(true);
    expect(keyPreview.length).toBe(4);
  });

  it('generates a different key every call', () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.plaintext).not.toBe(b.plaintext);
    expect(a.keyHash).not.toBe(b.keyHash);
  });
});

describe('hashApiKey', () => {
  it('is deterministic for the same input', () => {
    expect(hashApiKey('cs_live_abc')).toBe(hashApiKey('cs_live_abc'));
  });

  it('produces different hashes for different inputs', () => {
    expect(hashApiKey('cs_live_abc')).not.toBe(hashApiKey('cs_live_xyz'));
  });

  it('produces a 64-character hex string (SHA-256)', () => {
    const hash = hashApiKey('cs_live_abc');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
