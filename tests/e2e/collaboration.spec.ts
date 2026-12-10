import { signIn } from './accounts';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { initialCode } from '@codesync/protocol';

async function ready(page: Page) {
  await signIn(page);
  await page.goto('/');
  await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
}

async function downloadText(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download file' }).click();
  return readFile((await (await pending).path())!, 'utf8');
}

async function insertText(page: Page, text: string, atEnd = false) {
  await page.getByRole('textbox', { name: 'Code editor for main.ts' }).focus();
  await page.keyboard.press(atEnd ? 'ControlOrMeta+End' : 'ControlOrMeta+Home');
  await page.keyboard.insertText(text);
}

test('independent browsers merge edits, share reset and retain text after reload', async ({ page, browser }) => {
  test.setTimeout(60000);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  try {
    await ready(page);
    if (await page.getByRole('button', { name: 'Reset sample' }).isEnabled()) {
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Reset sample' }).click();
    }
    await ready(other);
    expect(await downloadText(page)).toBe(initialCode);
    expect(await downloadText(other)).toBe(initialCode);

    await Promise.all([
      insertText(page, '// browser Alice\n'),
      insertText(other, '\n// browser Bob\n', true),
    ]);
    for (const editor of [page, other]) {
      // Monaco virtualizes and reuses line elements. Compare full source instead
      // of relying on the currently rendered viewport or its DOM order.
      await expect.poll(() => downloadText(editor)).toContain('// browser Alice');
      await expect.poll(() => downloadText(editor)).toContain('// browser Bob');
    }
    const merged = await downloadText(page);
    expect(await downloadText(other)).toBe(merged);
    expect(merged.split(initialCode)).toHaveLength(2);

    // Each user's undo removes their own insertion, preserving the other user's.
    await page.getByRole('textbox', { name: 'Code editor for main.ts' }).focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => downloadText(other)).not.toContain('// browser Alice');
    expect(await downloadText(other)).toContain('// browser Bob');

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Reset sample' }).click();
    await expect.poll(() => downloadText(other)).toBe(initialCode);
    expect(await downloadText(page)).toBe(initialCode);

    await insertText(other, '// survives page reload\n');
    await expect(page.locator('.view-lines')).toContainText('// survives page reload');
    page.once('dialog', (dialog) => dialog.accept());
    await page.reload();
    await expect(page.getByText('Shared session connected', { exact: true })).toBeVisible();
    expect(await downloadText(page)).toBe(await downloadText(other));
  } finally {
    await otherContext.close();
  }
});

test('middle-of-file edits stay inside the name string after either browser reloads', async ({ page, browser }) => {
  test.setTimeout(60000);
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  try {
    await ready(page);
    if (await page.getByRole('button', { name: 'Reset sample' }).isEnabled()) {
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Reset sample' }).click();
    }
    await ready(other);
    const editor = page.getByRole('textbox', { name: 'Code editor for main.ts' });
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+Home');
    for (let line = 1; line < 14; line++) await page.keyboard.press('ArrowDown');
    // From the end of "  name: 'world',", move before the closing quote/comma.
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.insertText(', hello and goodbye');

    const expected = initialCode.replace("name: 'world',", "name: 'world, hello and goodbye',");
    expect(await downloadText(page)).toBe(expected);
    await expect.poll(() => downloadText(other)).toBe(expected);
    for (const tab of [page, other]) {
      tab.once('dialog', (dialog) => dialog.accept());
      await tab.reload();
      await expect(tab.getByText('Shared session connected', { exact: true })).toBeVisible();
      expect(await downloadText(tab)).toBe(expected);
    }
  } finally {
    await otherContext.close();
  }
});
