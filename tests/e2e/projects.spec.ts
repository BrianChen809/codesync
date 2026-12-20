import { expect, test, type Page } from '@playwright/test';
import { signIn } from './accounts';

async function explore(page: Page) {
  const toggle = page.getByRole('button', { name: 'Files', exact: true });
  if (await toggle.isVisible()) await toggle.click();
}

test('private files, execution, history, sharing, access revocation and trash', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120000);
  const second = await browser.newContext();
  try {
    const other = await second.newPage();
    await signIn(page);
    await signIn(other);
    const base = 'http://127.0.0.1:5174';
    const headers = { 'X-CodeSync-Request': '1' };
    const { user } = await (await second.request.get(base + '/api/auth/session')).json();
    await page.goto('/');
    await expect(page.getByRole('status')).toHaveText('Saved to database');
    await explore(page);
    await page.getByText('+ Workspace', { exact: true }).click();
    await page.getByLabel('Workspace name').fill('Orbit');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Reset sample' })).toHaveCount(0);
    await expect(page.getByRole('status')).toHaveText('Saved to database');
    await explore(page);
    await page.getByText('+ File', { exact: true }).click();
    await page.getByLabel('File path').fill('src/example.ts');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'src/example.ts' })).toBeVisible();
    await expect(page.getByRole('status')).toHaveText('Saved to database');
    await page.locator('.monaco-editor .view-lines').click({ position: { x: 8, y: 10 } });
    await page.keyboard.insertText('const count: number = 42; console.log(count)');
    await expect(page.getByRole('status')).toHaveText('Saved to database');
    await page.reload();
    await expect(page.locator('.view-lines')).toContainText('console.log');
    await page.getByRole('button', { name: /Run/ }).click();
    await expect(page.locator('.console pre')).toContainText('42', { timeout: 40000 });
    await expect(page.locator('.console pre')).toContainText('[Finished]');
    await page.screenshot({ path: info.outputPath('project.png'), fullPage: true });
    await page.getByText('Close output').click();
    await page.getByRole('button', { name: 'History' }).click();
    await page.getByLabel('Saved version').selectOption({ label: 'Original empty file' });
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByText('Restore version').click();
    await expect(page.locator('.view-lines')).not.toContainText('console.log');
    await expect(page.getByRole('status')).toHaveText('Saved to database');
    const [project] = await (await page.request.get('/api/projects', { headers })).json();
    const file = project.files.find((item: { path: string }) => item.path === 'src/example.ts').id;
    const history = () => second.request.get(base + '/api/projects/history/' + file, { headers });
    expect((await history()).status()).toBe(403);
    await explore(page);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByRole('button', { name: 'Grant access' }).click();
    const role = page.getByLabel('Role for ' + user.email);
    await expect(role).toBeVisible();
    await other.goto(base);
    await expect(other.locator('option', { hasText: 'Orbit' })).toHaveCount(1);
    await explore(other);
    await other.getByLabel('Workspace', { exact: true }).selectOption(project.id);
    await explore(other);
    await other.locator('.entry', { hasText: 'src/example.ts' }).click();
    await expect(other.getByText('Read only')).toBeVisible();
    await expect(other.getByRole('status')).toHaveText('Saved to database');
    expect((await history()).status()).toBe(200);
    const deny = await second.request.post(base + '/api/projects', {
      headers,
      data: { action: 'archive', project: project.id, file },
    });
    expect(deny.status()).toBe(403);
    await role.selectOption('editor');
    await expect(other.getByRole('button', { name: /Run/ })).toBeVisible({ timeout: 10000 });
    await expect(other.getByRole('status')).toHaveText('Saved to database');
    await other.locator('.view-lines').click({ position: { x: 8, y: 10 } });
    await other.keyboard.insertText('console.log(123)');
    await expect(page.locator('.view-lines')).toContainText('123');
    await role.selectOption('remove');
    await expect(other.getByText('Workspace unavailable')).toBeVisible({ timeout: 10000 });
    expect((await history()).status()).toBe(403);
    await page.getByRole('button', { name: 'Close', exact: true }).last().click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Move to trash' }).click();
    await expect(page.getByRole('heading', { name: 'main.ts' })).toBeVisible();
    await explore(page);
    await page.getByRole('button', { name: 'Trash (1)' }).click();
    await page.getByRole('button', { name: 'Recover' }).click();
    await expect(page.locator('.view-lines')).toContainText('123');
    await expect(page.getByRole('status')).toHaveText('Saved to database');
    await explore(page);
    await page.getByText('+ File', { exact: true }).click();
    await page.getByLabel('Import a local file (optional)').setInputFiles({
      name: 'hello.js', mimeType: 'text/javascript', buffer: Buffer.from('// imported\r\nconsole.log(321)'),
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.view-lines')).toContainText('321');
    await explore(page);
    await page.getByText('Rename / move').click();
    await page.getByLabel('File path').fill('lib/moved.js');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'lib/moved.js' })).toBeAttached();
    await page.reload();
    await expect(page.locator('.view-lines')).toContainText('321');
  } finally {
    await second.close();
  }
});
