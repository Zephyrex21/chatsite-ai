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
