import { Redis } from '@upstash/redis';
import { prisma } from './db';

const redis = Redis.fromEnv();
const key = (owner: string) => 'chatsite:history:' + owner;
export async function loadPreferences(owner: string) {
  const values = await redis.hgetall<Record<string, unknown>>(key(owner));
  const pins = new Set<string>();
  const names = new Map<string, string>();
  for (const [field, value] of Object.entries(values ?? {})) {
    if (field.startsWith('p:')) pins.add(field.slice(2));
    if (field.startsWith('n:') && typeof value === 'string' && value.startsWith('name:'))
      names.set(field.slice(2), value.slice(5));
  }
  return { pins, names };
}
export async function clearPreferences(owner: string, id: string) {
  await redis.hdel(key(owner), 'p:' + id, 'n:' + id);
}
export async function updatePreference(
  owner: string,
  id: string,
  change: { name: string } | { pinned: boolean },
) {
  const owned = await prisma.chatSession.findFirst({
    where: { id, userId: owner },
    select: { id: true },
  });
  if (!owned) return false;
  const field = ('name' in change ? 'n:' : 'p:') + id;
  const value =
    'name' in change
      ? change.name
        ? 'name:' + change.name
        : null
      : change.pinned
        ? 'pinned'
        : null;
  if (value) await redis.hset(key(owner), { [field]: value });
  else await redis.hdel(key(owner), field);
  return true;
}
