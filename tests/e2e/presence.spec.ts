import { signIn } from './accounts';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { initialCode } from '@codesync/protocol';

async function ready(page: Page, name: string, color: string) {
  await signIn(page);
  await page.goto('/');
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
  await page.getByLabel('Display name').fill(name);
  await page.getByLabel('Cursor color').selectOption(color);
  await page.getByRole('button', { name: 'Update profile' }).click();
}

async function download(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download file' }).click();
  return readFile((await (await pending).path())!, 'utf8');
}

const users = (page: Page) => page.getByRole('list', { name: 'Connected users' });
const input = (page: Page) => page.getByRole('textbox', { name: 'Code editor for main.ts' });

test('shows names, colored cursors and selections, then removes users who leave', async ({ page, browser }, testInfo) => {
  test.setTimeout(45000);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  try {
    await ready(page, 'Alice', '#71e8cc');
    if (await page.getByRole('button', { name: 'Reset sample' }).isEnabled()) {
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Reset sample' }).click();
    }
    await ready(other, 'Bob', '#7db7ff');
    await expect(users(page).getByRole('listitem')).toHaveCount(2);
    await expect(users(page)).toContainText('Bob');
    await expect(users(other)).toContainText('Alice');
    const before = await download(page);
    const id = await users(page).getByRole('listitem').filter({ hasText: 'Bob' }).getAttribute('data-client-id');

    await input(other).focus();
    await other.keyboard.press('ControlOrMeta+Home');
    await other.keyboard.press('Shift+ArrowRight');
    await other.keyboard.press('Shift+ArrowRight');
    await other.keyboard.press('Shift+ArrowRight');
    const head = page.locator(`.yRemoteSelectionHead-${id}`);
    await expect(head).toBeVisible();
    await expect(page.locator(`.yRemoteSelection-${id}`)).toHaveCount(1);
    await expect(head).toHaveCSS('border-left-color', 'rgb(125, 183, 255)');
    await expect.poll(() => head.evaluate((element) => getComputedStyle(element, '::after').content)).toContain('Bob');
    const previousY = (await head.boundingBox())!.y;
    await other.keyboard.press('ArrowDown');
    await expect.poll(async () => (await head.boundingBox())?.y).not.toBe(previousY);

    await other.getByLabel('Display name').fill('Robert');
    await other.getByLabel('Cursor color').selectOption('#f7bc73');
    await other.getByRole('button', { name: 'Update profile' }).click();
    await expect(users(page)).toContainText('Robert');
    await expect(head).toHaveCSS('border-left-color', 'rgb(247, 188, 115)');
    await expect.poll(() => head.evaluate((element) => getComputedStyle(element, '::after').content)).toContain('Robert');
    expect(await download(page)).toBe(before);
    await page.screenshot({ path: testInfo.outputPath('presence.png'), fullPage: true });

    await otherContext.close();
    await expect(users(page).getByRole('listitem')).toHaveCount(1);
    await expect(users(page)).not.toContainText('Robert');
    await expect(head).toHaveCount(0);
  } finally {
    await otherContext.close();
  }
});

test('removes offline presence and merges queued edits when the connection returns', async ({ page, browser }) => {
  test.setTimeout(60000);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  let blocked = false;
  let connection: WebSocketRoute | undefined;
  let upstream: WebSocketRoute | undefined;
  await other.routeWebSocket('**/collaboration/main', (route) => {
    if (blocked) { route.close({ code: 1001, reason: 'Test network interruption' }); return; }
    connection = route;
    upstream = route.connectToServer();
  });
  try {
    await ready(page, 'Alice', '#71e8cc');
    await ready(other, 'Bob', '#7db7ff');
    await expect(users(page)).toContainText('Bob');
    if (await page.getByRole('button', { name: 'Reset sample' }).isEnabled()) {
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Reset sample' }).click();
    }
    await expect.poll(() => download(other)).toBe(initialCode);
    const baseline = initialCode;
    blocked = true;
    await connection!.close({ code: 1001, reason: 'Test network interruption' });
    await upstream!.close({ code: 1001, reason: 'Test network interruption' });
    await expect(users(page)).not.toContainText('Bob');
    await expect(users(other).getByRole('listitem')).toHaveCount(0);

    await input(other).focus();
    await other.keyboard.press('ControlOrMeta+Home');
    await other.keyboard.insertText('// offline Bob\n');
    await expect(other.getByRole('status')).toHaveText('Offline: changes not confirmed saved');
    await input(page).focus();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.insertText('\n// online Alice\n');
    expect(await download(page)).not.toContain('// offline Bob');
    expect(await download(other)).not.toContain('// online Alice');

    blocked = false;
    await expect(users(page)).toContainText('Bob', { timeout: 10000 });
    await expect(other.getByText('Shared session connected', { exact: true })).toBeVisible();
    const expected = '// offline Bob\n' + baseline + '\n// online Alice\n';
    await expect.poll(() => download(page)).toBe(expected);
    await expect.poll(() => download(other)).toBe(expected);
    await expect(other.getByRole('status')).toHaveText('Saved to database');
    await expect(users(page).getByRole('listitem').filter({ hasText: 'Bob' })).toHaveCount(1);

    other.once('dialog', (dialog) => dialog.accept());
    await other.reload();
    await expect(other.getByText('Shared session connected', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(users(page).getByRole('listitem').filter({ hasText: 'Bob' })).toHaveCount(1);
    await expect(other.getByLabel('Display name')).toHaveValue('Bob');
    expect(await download(other)).toBe(expected);
  } finally {
    await otherContext.close();
  }
});
