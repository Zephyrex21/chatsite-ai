import { describe, it, expect } from 'vitest';
import type { ApiKey } from '@prisma/client';
import { ApiKeyService } from '@/lib/services/api-keys/api-key.service';
import type { ApiKeyRepository, CreateApiKeyInput } from '@/lib/repositories/api-key.repository';
import { hashApiKey } from '@/lib/api-keys/generate';

class FakeApiKeyRepository implements ApiKeyRepository {
  private keys = new Map<string, ApiKey>();
  private nextId = 1;
  public touchLastUsedCalls: string[] = [];

  async create(input: CreateApiKeyInput): Promise<ApiKey> {
    const key: ApiKey = {
      id: `key-${this.nextId++}`,
      userId: input.userId,
      label: input.label,
      keyHash: input.keyHash,
      keyPreview: input.keyPreview,
      isActive: true,
      createdAt: new Date(),
      lastUsedAt: null,
    };
    this.keys.set(key.id, key);
    return key;
  }
  async findByHash(keyHash: string): Promise<ApiKey | null> {
    for (const key of this.keys.values()) {
      if (key.keyHash === keyHash) return key;
    }
    return null;
  }
  async findById(id: string): Promise<ApiKey | null> {
    return this.keys.get(id) ?? null;
  }
  async findByUser(userId: string): Promise<ApiKey[]> {
    return Array.from(this.keys.values()).filter((k) => k.userId === userId);
  }
  async revoke(id: string): Promise<void> {
    const key = this.keys.get(id);
    if (key) key.isActive = false;
  }
  async touchLastUsed(id: string): Promise<void> {
    this.touchLastUsedCalls.push(id);
    const key = this.keys.get(id);
    if (key) key.lastUsedAt = new Date();
  }
}

describe('ApiKeyService.createKey', () => {
  it('creates a key and returns its plaintext exactly once', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    const { key, plaintext } = await service.createKey('user-1', 'My bot');

    expect(key.label).toBe('My bot');
    expect(key.userId).toBe('user-1');
    expect(plaintext).toMatch(/^cs_live_/);
    expect(key.keyHash).toBe(hashApiKey(plaintext));
  });

  it('trims whitespace from the label', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    const { key } = await service.createKey('user-1', '  My bot  ');
    expect(key.label).toBe('My bot');
  });

  it('rejects an empty label', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    await expect(service.createKey('user-1', '   ')).rejects.toMatchObject({
      code: 'INVALID_LABEL',
    });
  });

  it('rejects a label over 60 characters', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    await expect(service.createKey('user-1', 'x'.repeat(61))).rejects.toMatchObject({
      code: 'INVALID_LABEL',
    });
  });

  it('generates a distinct plaintext and hash for every key', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    const first = await service.createKey('user-1', 'Key A');
    const second = await service.createKey('user-1', 'Key B');
    expect(first.plaintext).not.toBe(second.plaintext);
    expect(first.key.keyHash).not.toBe(second.key.keyHash);
  });
});

describe('ApiKeyService.listKeys', () => {
  it('only returns keys belonging to the given user', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    await service.createKey('user-1', 'Key A');
    await service.createKey('user-2', 'Key B');

    const keys = await service.listKeys('user-1');
    expect(keys).toHaveLength(1);
    expect(keys[0]?.label).toBe('Key A');
  });
});

describe('ApiKeyService.revokeKey', () => {
  it('marks a key inactive', async () => {
    const repository = new FakeApiKeyRepository();
    const service = new ApiKeyService(repository);
    const { key } = await service.createKey('user-1', 'Key A');

    await service.revokeKey('user-1', key.id);

    const stored = await repository.findById(key.id);
    expect(stored?.isActive).toBe(false);
  });

  it('throws KEY_NOT_FOUND (not a permissions error) for a key owned by someone else', async () => {
    const repository = new FakeApiKeyRepository();
    const service = new ApiKeyService(repository);
    const { key } = await service.createKey('user-1', 'Key A');

    await expect(service.revokeKey('user-2', key.id)).rejects.toMatchObject({
      code: 'KEY_NOT_FOUND',
    });
    const stored = await repository.findById(key.id);
    expect(stored?.isActive).toBe(true); // untouched
  });

  it('throws KEY_NOT_FOUND for an id that never existed', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    await expect(service.revokeKey('user-1', 'does-not-exist')).rejects.toMatchObject({
      code: 'KEY_NOT_FOUND',
    });
  });
});

describe('ApiKeyService.authenticate', () => {
  it('returns the owning userId for a valid bearer token', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    const { plaintext } = await service.createKey('user-1', 'Key A');

    const userId = await service.authenticate(`Bearer ${plaintext}`);
    expect(userId).toBe('user-1');
  });

  it('updates lastUsedAt on successful authentication', async () => {
    const repository = new FakeApiKeyRepository();
    const service = new ApiKeyService(repository);
    const { plaintext, key } = await service.createKey('user-1', 'Key A');

    await service.authenticate(`Bearer ${plaintext}`);

    expect(repository.touchLastUsedCalls).toContain(key.id);
  });

  it('returns null for a missing Authorization header', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    expect(await service.authenticate(null)).toBeNull();
  });

  it('returns null for a header without the Bearer scheme', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    expect(await service.authenticate('cs_live_something')).toBeNull();
  });

  it('returns null for an unknown key', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    expect(await service.authenticate('Bearer cs_live_not_a_real_key')).toBeNull();
  });

  it('returns null for a revoked key', async () => {
    const repository = new FakeApiKeyRepository();
    const service = new ApiKeyService(repository);
    const { plaintext, key } = await service.createKey('user-1', 'Key A');
    await service.revokeKey('user-1', key.id);

    expect(await service.authenticate(`Bearer ${plaintext}`)).toBeNull();
  });

  it('returns null for an empty bearer token', async () => {
    const service = new ApiKeyService(new FakeApiKeyRepository());
    expect(await service.authenticate('Bearer ')).toBeNull();
  });
});
