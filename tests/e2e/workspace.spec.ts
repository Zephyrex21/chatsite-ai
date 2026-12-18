import { expect, test } from '@playwright/test';
const site = { url: 'https://example.com/', title: 'Example Domain' };
test('a failed turn can be retried, inspected in Sources, and unshared', async ({ page }) => {
  await page.route('**/api/chat/session/demo', (route) =>
    route.fulfill({
      json: {
        sessionId: 'demo',
        site,
        messages: [],
        additionalSources: [],
        suggestedQuestions: [],
        changedSinceLastMessage: [],
        isShared: true,
      },
    }),
  );
  await page.route('**/api/chat/session/demo/share', (route) =>
    route.fulfill({ status: route.request().method() === 'DELETE' ? 204 : 405 }),
  );
  let tries = 0;
  await page.route('**/api/chat', async (route) => {
    if (!tries++) return route.fulfill({ status: 502, json: { error: 'Temporary problem' } });
    expect(route.request().postDataJSON().retry).toBe(true);
    return route.fulfill({
      contentType: 'text/plain',
      body:
        'Example [1]\n\n| Name | Value |\n| --- | --- |\n| A | B |' +
        String.fromCharCode(0) +
        JSON.stringify({
          sources: [
            {
              index: 1,
              siteUrl: site.url,
              chunkIndex: 0,
              snippet: 'A passage from the website.',
              similarity: 0.8,
            },
          ],
        }),
    });
  });
  await page.goto('/chat/demo');
  await page.getByRole('button', { name: 'Revoke link' }).click();
  await expect(page.getByRole('button', { name: 'Revoke link' })).toHaveCount(0);
  const input = page.locator('#chat-composer-input');
  await input.fill('One question');
  await input.press('Enter');
  await page.getByRole('button', { name: 'Retry answer' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByText('One question', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Sources 1', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Conversation sources' });
  await panel.getByText('Excerpt 1').click();
  await expect(panel.getByText('A passage from the website.')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Compare with another page' })).toBeVisible();
  await page.getByRole('button', { name: 'Hide history' }).click();
  await page.getByRole('button', { name: 'Show history' }).click();
  await expect(page.getByRole('separator', { name: 'Resize history' })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
});

test('real session progress protocol enables the question box and displays suggestions', async ({
  page,
}) => {
  await page.route('**/api/chat/session', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body: [
        { stage: 'reading' },
        { stage: 'indexing', words: 133 },
        { stage: 'opening' },
        { chat: { sessionId: 'quick', site } },
        { questions: ['What does the page say?'] },
      ]
        .map((x) => JSON.stringify(x) + '\n')
        .join(''),
    }),
  );
  await page.goto('/');
  await page.getByLabel('Website URL').fill('example.com');
  await page.getByRole('button', { name: 'Start chatting' }).click();
  await expect(page.locator('#chat-composer-input')).toBeEnabled({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'What does the page say?' })).toBeVisible();
  await page.keyboard.press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
});
