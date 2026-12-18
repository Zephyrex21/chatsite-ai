import { test, expect } from '@playwright/test';

const created = {
  sessionId: 'stream-test',
  site: { title: 'Example Domain', url: 'https://example.com/' },
  suggestedQuestions: [],
};

test('opens the workspace before the scrape finishes and enables questions only when ready', async ({
  page,
}) => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let posts = 0;
  await page.route('**/api/chat/session', async (route) => {
    posts++;
    await hold;
    await route.fulfill({ json: created });
  });
  await page.goto('/');
  await page.getByLabel('Website URL').fill('example.com');
  await page.getByRole('button', { name: 'Start chatting' }).click();
  await expect(page).toHaveURL(/\/chat\/new$/);
  await expect(page.getByRole('heading', { name: /Reading the page/ })).toBeVisible();
  const composer = page.locator('#chat-composer-input');
  await expect(composer).toBeDisabled();
  release();
  await expect(page).toHaveURL(/\/chat\/stream-test$/);
  await expect(composer).toBeEnabled();
  expect(posts).toBe(1);
});

test('retries a failed page load in the workspace', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/chat/session', (route) =>
    ++attempts === 1
      ? route.fulfill({ status: 502, json: { error: 'Page unavailable right now' } })
      : route.fulfill({ json: created }),
  );
  await page.goto('/');
  await page.getByLabel('Website URL').fill('example.com');
  await page.getByRole('button', { name: 'Start chatting' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('Page unavailable right now');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#chat-composer-input')).toBeEnabled();
  expect(attempts).toBe(2);
});

test('renders the first answer while the network is still open and can stop the next answer', async ({
  page,
}) => {
  await page.route('**/api/chat/session/stream-test', (route) =>
    route.fulfill({
      json: { ...created, messages: [], additionalSources: [], changedSinceLastMessage: [] },
    }),
  );
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (input !== '/api/chat' || new Headers(init?.headers).get('Accept') !== 'text/event-stream')
        return realFetch(input, init);
      const stream = new ReadableStream({
        start(controller) {
          const push = (event: object) =>
            controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
          push({ type: 'start' });
          push({ type: 'delta', text: 'First words' });
          window.addEventListener(
            'releaseAnswer',
            () => {
              push({ type: 'delta', text: ' and last words.' });
              push({ type: 'done' });
              controller.close();
            },
            { once: true, signal: init?.signal ?? undefined },
          );
          init?.signal?.addEventListener('abort', () =>
            controller.error(new DOMException('Cancelled', 'AbortError')),
          );
        },
      });
      return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    };
  });
  await page.goto('/chat/stream-test');
  const composer = page.locator('#chat-composer-input');
  await composer.fill('What is on this page?');
  await composer.press('Enter');
  await expect(page.getByText('First words', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy answer' })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('releaseAnswer')));
  await expect(page.getByText('First words and last words.')).toBeVisible();
  await expect(composer).toBeEnabled();
  await composer.fill('Tell me more.');
  await composer.press('Enter');
  await expect(page.getByText('First words', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Stop generating' }).click();
  await expect(composer).toBeEnabled();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry answer' }).click();
  await expect(page.getByText('First words', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Tell me more.', { exact: true })).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('releaseAnswer')));
  await expect(page.getByText('First words and last words.')).toHaveCount(2);
  await expect(composer).toBeEnabled();
});
