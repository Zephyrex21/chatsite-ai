import type { ApiKey } from '@prisma/client';
import type { ApiKeyRepository } from '@/lib/repositories/api-key.repository';
import { generateApiKey, hashApiKey } from '@/lib/api-keys/generate';

export type ApiKeyErrorCode = 'KEY_NOT_FOUND' | 'INVALID_LABEL';

export class ApiKeyError extends Error {
  readonly code: ApiKeyErrorCode;
  constructor(code: ApiKeyErrorCode, message: string) {
    super(message);
    this.name = 'ApiKeyError';
    this.code = code;
  }
}

const MAX_LABEL_LENGTH = 60;

/**
 * Manages developer API keys and authenticates incoming `/api/v1/*`
 * requests against them. Two very different trust contexts share this
 * one class: createKey/listKeys/revokeKey are called from the signed-in
 * web app (auth via the normal session cookie, ownership-checked the
 * same way every other per-user resource in this codebase is);
 * authenticate() is called from a public route with no session cookie
 * at all — its only credential is the bearer token itself.
 */
export class ApiKeyService {
  constructor(private readonly repository: ApiKeyRepository) {}

  /** Returns the new key's plaintext ONCE — the caller is responsible for showing it to the user immediately and never storing it themselves. */
  async createKey(userId: string, label: string): Promise<{ key: ApiKey; plaintext: string }> {
    const trimmedLabel = label.trim();
    if (trimmedLabel.length === 0 || trimmedLabel.length > MAX_LABEL_LENGTH) {
      throw new ApiKeyError(
        'INVALID_LABEL',
        `Label must be between 1 and ${MAX_LABEL_LENGTH} characters.`,
      );
    }

    const generated = generateApiKey();
    const key = await this.repository.create({
      userId,
      label: trimmedLabel,
      keyHash: generated.keyHash,
      keyPreview: generated.keyPreview,
    });
    return { key, plaintext: generated.plaintext };
  }

  async listKeys(userId: string): Promise<ApiKey[]> {
    return this.repository.findByUser(userId);
  }

  /** Ownership-checked the same way every other per-user mutation in this codebase is — a key id you don't own reports as not-found, not forbidden. */
  async revokeKey(userId: string, keyId: string): Promise<void> {
    const key = await this.repository.findById(keyId);
    if (!key || key.userId !== userId) {
      throw new ApiKeyError('KEY_NOT_FOUND', `No API key found for id "${keyId}".`);
    }
    await this.repository.revoke(keyId);
  }

  /**
   * Authenticates a `/api/v1/*` request from its Authorization header.
   * Returns the owning userId on success, or null on any failure
   * (missing header, malformed header, unknown key, revoked key) —
   * deliberately a single undifferentiated failure mode rather than
   * distinct error codes, so a caller probing which failure reason
   * applies can't learn anything about whether a given key exists at
   * all. The route calling this is responsible for turning null into a
   * generic 401.
   *
   * Updates lastUsedAt on success — best-effort, not awaited-and-
   * blocking the response, since a delayed "last used" timestamp is a
   * cosmetic staleness, not a correctness issue worth adding request
   * latency for.
   */
  async authenticate(authorizationHeader: string | null): Promise<string | null> {
    if (!authorizationHeader?.startsWith('Bearer ')) return null;
    const plaintext = authorizationHeader.slice('Bearer '.length).trim();
    if (!plaintext) return null;

    const key = await this.repository.findByHash(hashApiKey(plaintext));
    if (!key || !key.isActive) return null;

    void this.repository.touchLastUsed(key.id);
    return key.userId;
  }
}
