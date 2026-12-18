import { expect, test, vi } from 'vitest';
const fake = vi.hoisted(() => ({
  hset: vi.fn(),
  hdel: vi.fn(),
  hgetall: vi.fn(),
  findFirst: vi.fn(),
}));
vi.mock('@upstash/redis', () => ({ Redis: { fromEnv: () => fake } }));
vi.mock('@/lib/repositories/db', () => ({
  prisma: { chatSession: { findFirst: fake.findFirst } },
}));
import {
  loadPreferences,
  clearPreferences,
  updatePreference,
} from '@/lib/repositories/history-preferences';
test('only an owned chat can be renamed or pinned, and preferences can be cleared', async () => {
  fake.findFirst.mockResolvedValueOnce(null).mockResolvedValue({ id: 'abc' });
  expect(await updatePreference('owner', 'abc', { pinned: true })).toBe(false);
  expect(fake.findFirst).toHaveBeenCalledWith({
    where: { id: 'abc', userId: 'owner' },
    select: { id: true },
  });
  expect(fake.hset).not.toHaveBeenCalled();
  await updatePreference('owner', 'abc', { pinned: true });
  await updatePreference('owner', 'abc', { name: '123' });
  expect(fake.hset).toHaveBeenCalledWith('chatsite:history:owner', { 'n:abc': 'name:123' });
  fake.hgetall.mockResolvedValue({ 'p:abc': 'pinned', 'n:abc': 'name:123' });
  const prefs = await loadPreferences('owner');
  expect(prefs.pins.has('abc')).toBe(true);
  expect(prefs.names.get('abc')).toBe('123');
  await updatePreference('owner', 'abc', { pinned: false });
  expect(fake.hdel).toHaveBeenCalledWith('chatsite:history:owner', 'p:abc');
  await clearPreferences('owner', 'abc');
  expect(fake.hdel).toHaveBeenCalledWith('chatsite:history:owner', 'p:abc', 'n:abc');
});
