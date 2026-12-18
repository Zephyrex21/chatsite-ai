import { test, expect } from '@playwright/test';
test('reader, search, draft recovery, editing and regeneration work together', async ({ page }) => {
  const site = { url: 'https://example.com/', title: 'Example page' };
  await page.route('**/api/chat/session/sample*', (r) =>
    r.fulfill({
      json: r.request().url().includes('reader=')
        ? { text: '## Planet facts\n\nMars has two moons.\n\nEarth has one.' }
        : {
            sessionId: 'sample',
            site,
            additionalSources: [],
            changedSinceLastMessage: [],
            suggestedQuestions: [],
            messages: [
              { role: 'user', content: 'How many moons?' },
              { role: 'assistant', content: 'Two moons.' },
            ],
          },
    }),
  );
  await page.route('**/api/chat', (r) =>
    r.fulfill({ body: 'Mars has two moons.', contentType: 'text/plain' }),
  );
  await page.goto('/chat/sample');
  const input = page.locator('#chat-composer-input');
  await expect(input).toBeEnabled({ timeout: 15000 });
  await input.fill('Saved draft');
  await page.reload();
  await expect(input).toHaveValue('Saved draft');
  await input.fill('');
  await page.getByRole('button', { name: 'Website reader' }).click();
  const reader = page.getByRole('complementary', { name: 'Website reader' });
  await expect(reader.getByText('Earth has one.')).toBeVisible();
  await reader.getByRole('searchbox').fill('Mars');
  await expect(reader.getByText('Earth has one.')).toHaveCount(0);
  await expect(reader.getByText('Mars has two moons.')).toBeVisible();
  await page.setViewportSize({ width: 375, height: 800 });
  await expect(reader).toBeVisible();
  await reader.getByRole('button', { name: 'Close reader' }).click();
  await page.getByRole('button', { name: 'Find in conversation' }).click();
  await page.getByRole('searchbox', { name: 'Search messages' }).fill('how many');
  await expect(page.getByText('Two moons.', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Find in conversation' }).click();
  await page.getByRole('button', { name: 'Regenerate', exact: true }).click();
  await expect(page.getByText('Mars has two moons.')).toBeVisible();
  await expect(page.getByText('How many moons?')).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit as new question' }).click();
  await expect(input).toHaveValue('How many moons?');
});

test('code copying, source shortcut and the character counter work locally', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const site = { url: 'https://example.org/', title: 'Example' };
  let requests = 0;
  await page.route('**/api/chat', (route) => {
    requests++;
    return route.abort();
  });
  await page.route('**/api/chat/session/quick-test', (route) =>
    route.fulfill({
      json: {
        sessionId: 'quick-test',
        site,
        additionalSources: [],
        changedSinceLastMessage: [],
        suggestedQuestions: [],
        messages: [
          { role: 'user', content: 'Code?' },
          { role: 'assistant', content: ['```js', 'const answer = 42;', '```'].join('\n') },
        ],
      },
    }),
  );
  await page.goto('/chat/quick-test');
  await page.getByRole('button', { name: 'Copy code' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('const answer = 42;');
  const input = page.locator('#chat-composer-input');
  await input.fill('a'.repeat(3999));
  await expect(page.getByText('1 character remaining')).toBeVisible();
  await input.fill('/sources');
  await input.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Conversation sources' })).toBeVisible();
  expect(requests).toBe(0);
});

test('history groups by local day and keeps drafts until deletion succeeds', async ({ page }) => {
  const site = { url: 'https://example.org/', title: 'Sample conversation' };
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({
      json: { user: { id: 'local-user', name: 'Tester' }, expires: '2099-12-01T00:00:00Z' },
    }),
  );
  await page.route('**/api/chat/sessions*', (route) =>
    route.fulfill({
      json: { sessions: [{ id: 'old', site, updatedAt: new Date().toISOString() }] },
    }),
  );
  let deletes = 0;
  await page.route('**/api/chat/session/old', (route) =>
    route.fulfill({ status: ++deletes === 1 ? 503 : 204 }),
  );
  await page.route('**/api/chat/session/sample', (route) =>
    route.fulfill({
      json: {
        sessionId: 'sample',
        site,
        additionalSources: [],
        changedSinceLastMessage: [],
        suggestedQuestions: [],
        messages: [],
      },
    }),
  );
  await page.goto('/chat/sample');
  const history = page.locator('#desktop-history');
  await expect(history.getByText('Today')).toBeVisible({ timeout: 15000 });
  await page.evaluate(() => sessionStorage.setItem('chatsite:draft:old', 'keep'));
  const remove = async () => {
    await history.getByRole('button', { name: 'Delete this chat' }).click();
    await history.getByRole('button', { name: 'Delete', exact: true }).click();
  };
  await remove();
  await expect(history.getByRole('alert')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('chatsite:draft:old'))).toBe('keep');
  await remove();
  await expect(history.getByText('Sample conversation')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('chatsite:draft:old'))).toBeNull();
});
