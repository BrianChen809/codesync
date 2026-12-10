import { signIn } from './accounts';
import { expect, test } from '@playwright/test';

test('reaches the real backend through the frontend proxy', async ({ page, request }) => {
  const response = await request.get('/api/health');
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ status: 'ok', service: 'codesync-server' });
  await signIn(page);
  await page.goto('/');
  await expect(page.getByText('Backend connected', { exact: true })).toBeVisible();
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
});

test('reports an outage and recovers without losing local text', async ({ page }) => {
  // Simulate transport failure at the browser boundary, then return to the real server.
  let unavailable = false;
  await page.route('**/api/health', async (route) => {
    if (unavailable) await route.abort();
    else await route.continue();
  });
  await signIn(page);
  await page.goto('/');
  await expect(page.getByText('Backend connected', { exact: true })).toBeVisible();
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
  await page.locator('.monaco-editor .view-lines').click({ position: { x: 30, y: 12 } });
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.insertText('// local text survives backend loss\n');
  unavailable = true;
  await expect(page.getByText('Backend unavailable · retrying', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('status')).toHaveText('Saved to database');
  unavailable = false;
  await expect(page.getByText('Backend connected', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.view-lines')).toContainText('// local text survives backend loss');
});
