import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// OWASP scrypt profile: N=2^15, r=8, p=3. Bound concurrent work to limit memory use.
let active = 0;
export class PasswordBusy extends Error {}
function derive(password: string, salt: string): Promise<Buffer> {
  if (active >= 2) return Promise.reject(new PasswordBusy());
  active++;
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, result) => {
      active--;
      if (error) reject(error); else resolve(result);
    });
  });
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt-v1$${salt}$${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: string, stored?: string) {
  // Missing accounts still perform the same expensive hash operation.
  const [version, salt, expected] = stored?.split('$') ?? ['scrypt-v1', '0'.repeat(32), '0'.repeat(128)];
  if (version !== 'scrypt-v1' || !/^[a-f0-9]{32}$/.test(salt ?? '') || !/^[a-f0-9]{128}$/.test(expected ?? '')) return false;
  const actual = await derive(password, salt!);
  return timingSafeEqual(actual, Buffer.from(expected!, 'hex')) && Boolean(stored);
}
