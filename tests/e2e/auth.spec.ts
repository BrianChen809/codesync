import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { signIn } from './accounts';
import { messageSaved } from '@codesync/protocol';

test('registers, restores a session after reload, logs out across tabs, and signs in again', async ({ page, context }) => {
  test.setTimeout(60000);
  const email = `${randomUUID()}@example.test`;
  const password = 'a long browser login passphrase';
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to CodeSync' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download file' })).toHaveCount(0);
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Saved to database');
  const cookies = await context.cookies();
  expect(cookies.find(cookie => cookie.name === 'codesync_session')).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
  expect(await page.evaluate(() => document.cookie)).not.toContain('codesync_session');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.getByText('Shared session connected', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Saved to database');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  for (const tab of [page, other]) {
    await expect(tab.getByRole('heading', { name: 'Sign in to CodeSync' })).toBeVisible();
    await expect(tab.locator('.monaco-editor')).toHaveCount(0);
  }
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('an incorrect browser passphrase');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Account access' }).getByRole('alert')).toHaveText('Email or password is incorrect.');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
});

test('shows a retry action if session lookup cannot reach the backend', async ({ page }) => {
  await page.route('**/api/auth/session', route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Account access' }).getByRole('alert')).toContainText('Cannot reach CodeSync');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
  await page.unroute('**/api/auth/session');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to CodeSync' })).toBeVisible();
});

test('retains a downloadable local copy when logout interrupts unconfirmed edits', async ({ page, context }) => {
  test.setTimeout(45000);
  await signIn(page);
  // Hold save receipts, while allowing real document updates and session close frames.
  await page.routeWebSocket('**/collaboration/main', route => {
    const upstream = route.connectToServer();
    upstream.onMessage(message => {
      if (typeof message === 'string' || message[0] !== messageSaved) route.send(message);
    });
  });
  await page.goto('/');
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Code editor for main.ts' }).focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.insertText('// recover this session text\n');
  await expect(page.getByRole('status')).toHaveText('Saving to database...');
  const logout = await context.request.post('/api/auth/logout', {
    headers: { Origin: 'http://127.0.0.1:5174', 'X-CodeSync-Request': '1' }, data: {},
  });
  expect(logout.status()).toBe(204);
  await expect(page.getByRole('heading', { name: 'Sign in to CodeSync' })).toBeVisible();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download recovery copy' }).click();
  const download = await pending;
  expect(await readFile((await download.path())!, 'utf8')).toContain('// recover this session text');
});
