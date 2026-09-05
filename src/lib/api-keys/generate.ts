import { randomBytes, createHash } from 'crypto';

const KEY_PREFIX = 'cs_live_';
const PREVIEW_LENGTH = 4;

export interface GeneratedApiKey {
  /** The full, real key — shown to the caller exactly once. Never stored anywhere. */
  plaintext: string;
  /** SHA-256 digest of `plaintext` — what actually gets stored and looked up against on every request. */
  keyHash: string;
  /** The last few characters, safe to store/display forever so a key list can be told apart at a glance. */
  keyPreview: string;
}

/**
 * Generates a new developer API key. The prefix (`cs_live_`) exists
 * purely for recognizability — the same reason Stripe/GitHub tokens have
 * one — so a key pasted into a support ticket, a git diff, or a secret
 * scanner is instantly identifiable as a ChatSite key, not to convey any
 * permission tier (there's only one kind of key today).
 */
export function generateApiKey(): GeneratedApiKey {
  const plaintext = KEY_PREFIX + randomBytes(24).toString('base64url');
  return {
    plaintext,
    keyHash: hashApiKey(plaintext),
    keyPreview: plaintext.slice(-PREVIEW_LENGTH),
  };
}

/**
 * Hashes a plaintext key for lookup/comparison. Deliberately a single
 * fast SHA-256 pass, not a slow/salted password hash (bcrypt, scrypt,
 * argon2) — those exist to slow down brute-forcing a low-entropy,
 * human-chosen secret. An API key is a 24-byte cryptographically random
 * value; brute-forcing it is already infeasible regardless of hash
 * speed, and a fast deterministic hash is what allows looking a key up
 * by exact match in one indexed query instead of iterating every stored
 * key to run a slow comparison against each.
 */
export function hashApiKey(plaintext: string): string {
  return createHash('sha256').update(plaintext).digest('hex');
}
