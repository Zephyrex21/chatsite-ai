import { afterEach, it, expect, vi } from 'vitest';
import { checkBudget, budgetUnavailable } from '@/lib/rate-limit/check';
import { readKey, storeKey } from '@/lib/key-storage';
import { starterQuestions } from '@/lib/starter-questions';
import { retrievalQuery } from '@/lib/services/chat/chat.service';
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});
it('defaults to tab storage, upgrades only with consent and clears both copies', () => {
  storeKey('demo', ' key ');
  expect(localStorage.getItem('demo')).toBeNull();
  expect(readKey('demo')).toBe('key');
  storeKey('demo', 'new', true);
  expect(sessionStorage.getItem('demo')).toBeNull();
  expect(readKey('demo')).toBe('new');
  storeKey('demo', '');
  expect(readKey('demo')).toBeNull();
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(readKey('demo')).toBeNull();
});
it('fails closed on timeout and distinguishes unavailable Redis from a normal denial', async () => {
  for (const limit of [
    async () => {
      throw Error('down');
    },
    async () => ({ success: true, reason: 'timeout' }),
  ]) {
    expect(await checkBudget({ limit }, 'a')).toMatchObject({ success: false, unavailable: true });
  }
  expect(await checkBudget({ limit: async () => ({ success: false }) }, 'a')).toEqual({
    success: false,
    unavailable: false,
  });
  expect(budgetUnavailable().status).toBe(503);
});
it('builds starter questions from headings without exposing raw HTML', () => {
  const q = starterQuestions('# Menu\n## Solar energy\n## Solar energy\n## <script>', 'Example');
  expect(q).toHaveLength(3);
  expect(q[0]).toContain('Solar energy');
  expect(starterQuestions('', 'Mars')[0]).toContain('Mars');
  expect(starterQuestions('', null)).toHaveLength(2);
});
it('adds recent context to follow-up searches only', () => {
  const h = [
    { role: 'user', content: 'Tell me about Mars' },
    { role: 'assistant', content: 'Mars is a planet.' },
  ];
  expect(retrievalQuery('How large is it?', h)).toContain('Mars');
  expect(retrievalQuery('How large is Earth?', h)).toBe('How large is Earth?');
  expect(retrievalQuery('How large is it?', [])).toBe('How large is it?');
});
