import type { ApiKey } from '@prisma/client';
import { prisma } from './db';

export interface CreateApiKeyInput {
  userId: string;
  label: string;
  keyHash: string;
  keyPreview: string;
}

/**
 * Abstraction over ApiKey persistence, same reasoning as every other
 * repository in this codebase: ApiKeyService depends on this interface,
 * not on Prisma directly, so it stays unit-testable with an in-memory
 * fake.
 */
export interface ApiKeyRepository {
  create(input: CreateApiKeyInput): Promise<ApiKey>;
  /** Looked up on every authenticated /api/v1 request — see ApiKeyService.authenticate. */
  findByHash(keyHash: string): Promise<ApiKey | null>;
  findById(id: string): Promise<ApiKey | null>;
  findByUser(userId: string): Promise<ApiKey[]>;
  revoke(id: string): Promise<void>;
  touchLastUsed(id: string): Promise<void>;
}

export class PrismaApiKeyRepository implements ApiKeyRepository {
  async create(input: CreateApiKeyInput): Promise<ApiKey> {
    return prisma.apiKey.create({ data: input });
  }

  async findByHash(keyHash: string): Promise<ApiKey | null> {
    return prisma.apiKey.findUnique({ where: { keyHash } });
  }

  async findById(id: string): Promise<ApiKey | null> {
    return prisma.apiKey.findUnique({ where: { id } });
  }

  async findByUser(userId: string): Promise<ApiKey[]> {
    return prisma.apiKey.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }

  async revoke(id: string): Promise<void> {
    await prisma.apiKey.update({ where: { id }, data: { isActive: false } });
  }

  async touchLastUsed(id: string): Promise<void> {
    await prisma.apiKey.update({ where: { id }, data: { lastUsedAt: new Date() } });
  }
}
