import { test, expect } from '@playwright/test';
const site = { url: 'https://example.com/', title: 'Example' };
const source = {
  siteUrl: site.url,
  siteTitle: site.title,
  snippet: 'Two moons orbit Mars.',
  chunkIndex: 0,
  index: 1,
  similarity: 0.92,
};
test('organize signed-in chats, jump to a citation, and search without intercepting typing', async ({
  page,
}) => {
  await page.route('**/api/auth/session', (r) =>
    r.fulfill({
      json: { user: { id: 'member', name: 'Tester' }, expires: '2099-12-01T00:00:00Z' },
    }),
  );
  const row = { id: 'test', site, updatedAt: new Date().toISOString(), name: '', pinned: false };
  await page.route('**/api/chat/sessions*', (r) => {
    if (r.request().method() === 'PATCH') {
      Object.assign(row, r.request().postDataJSON());
      return r.fulfill({ status: 204 });
    }
    return r.fulfill({ json: { sessions: [row] } });
  });
  await page.route('**/api/chat/session/test*', (r) =>
    r.fulfill({
      json: r.request().url().includes('reader=')
        ? { text: 'About Mars. Two moons orbit Mars. Planetary science.' }
        : {
            sessionId: 'test',
            site,
            additionalSources: [],
            suggestedQuestions: [],
            changedSinceLastMessage: [],
            messages: [
              { role: 'user', content: 'How many?' },
              { role: 'assistant', content: 'Two [1]', sources: [source] },
            ],
          },
    }),
  );
  await page.goto('/chat/test');
  const history = page.locator('#desktop-history');
  const options = history.getByRole('button', { name: 'Chat options' });
  await options.click();
  await history.getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(history.getByText('Pinned', { exact: true })).toBeVisible();
  await options.click();
  await history.getByRole('button', { name: 'Rename' }).click();
  await history.getByRole('textbox', { name: 'Chat name' }).fill('Space research');
  await history.getByRole('button', { name: 'Save name' }).click();
  await expect(history.getByRole('link', { name: 'Space research' })).toBeVisible();
  await page.reload();
  await expect(history.getByText('Pinned', { exact: true })).toBeVisible();
  await options.click();
  await history.getByRole('button', { name: 'Unpin' }).click();
  await expect(history.getByText('Today')).toBeVisible();
  await page.keyboard.press('s');
  await page.getByText('Excerpt 1').click();
  await page.getByRole('button', { name: 'Show in Reader' }).click();
  await expect(page.locator('.reader mark')).toHaveText(source.snippet);
  await page.keyboard.press('Escape');
  await page.keyboard.press('f');
  const find = page.getByRole('searchbox', { name: 'Search messages' });
  await expect(find).toBeFocused();
  await page.keyboard.type('rsf');
  await expect(find).toHaveValue('rsf');
  await page.keyboard.press('Escape');
  await page.keyboard.press('r');
  await expect(page.locator('.reader')).toBeVisible();
});
