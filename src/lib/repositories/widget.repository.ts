import type { Widget } from '@prisma/client';
import { prisma } from './db';

export interface CreateWidgetInput {
  userId: string;
  sessionId: string;
  allowedOrigin: string;
}

/**
 * Abstraction over Widget persistence, same reasoning as every other
 * repository in this codebase: WidgetService depends on this interface,
 * not on Prisma directly, so it stays unit-testable with an in-memory
 * fake.
 */
export interface WidgetRepository {
  create(input: CreateWidgetInput): Promise<Widget>;
  findByPublicKey(publicKey: string): Promise<Widget | null>;
  /** One widget per session by convention (enforced by WidgetService, not a DB constraint) — this is how it checks "does one already exist". */
  findBySession(sessionId: string): Promise<Widget | null>;
  findByUser(userId: string): Promise<Widget[]>;
  setActive(id: string, isActive: boolean): Promise<Widget>;
  delete(id: string): Promise<void>;
}

export class PrismaWidgetRepository implements WidgetRepository {
  async create(input: CreateWidgetInput): Promise<Widget> {
    return prisma.widget.create({ data: input });
  }

  async findByPublicKey(publicKey: string): Promise<Widget | null> {
    return prisma.widget.findUnique({ where: { publicKey } });
  }

  async findBySession(sessionId: string): Promise<Widget | null> {
    return prisma.widget.findFirst({ where: { sessionId } });
  }

  async findByUser(userId: string): Promise<Widget[]> {
    return prisma.widget.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  }

  async setActive(id: string, isActive: boolean): Promise<Widget> {
    return prisma.widget.update({ where: { id }, data: { isActive } });
  }

  async delete(id: string): Promise<void> {
    await prisma.widget.delete({ where: { id } });
  }
}
