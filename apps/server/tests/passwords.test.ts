import { hashPassword, verifyPassword } from '../src/passwords';

test('passwords use independent salts and verify without storing the original text', async () => {
  const password = 'a unique learning passphrase';
  const a = await hashPassword(password);
  const b = await hashPassword(password);
  expect(a).not.toBe(b);
  expect(a).not.toContain(password);
  expect(await verifyPassword(password, a)).toBe(true);
  expect(await verifyPassword('a different long passphrase', a)).toBe(false);
  expect(await verifyPassword(password)).toBe(false);
});
