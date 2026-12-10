import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';

export async function signIn(page: Page) {
  const api = page.context().request;
  const session = await api.get('http://127.0.0.1:5174/api/auth/session');
  if ((await session.json()).user) return;
  const response = await api.post('http://127.0.0.1:5174/api/auth/register', {
    headers: { Origin: 'http://127.0.0.1:5174', 'X-CodeSync-Request': '1' },
    data: { email: `${randomUUID()}@example.test`, password: 'a unique browser test passphrase' },
  });
  expect(response.status()).toBe(201);
}
