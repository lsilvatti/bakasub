import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto'

/** scrypt cost (N = 2^15): ~50 ms per login on a small NAS, still costly for offline guessing. */
const PARAMS = { N: 32_768, r: 8, p: 1 } as const
const KEY_LENGTH = 32
const PREFIX = 'scrypt'

function derive(password: string, salt: Buffer, o: ScryptOptions, length: number): Promise<Buffer> {
  return new Promise((ok, fail) =>
    // maxmem above 128 * N * r (32 MiB at the defaults), or node refuses the cost.
    scrypt(
      password.normalize('NFC'),
      salt,
      length,
      { ...o, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? fail(err) : ok(key))
    )
  )
}

/** `scrypt$N$r$p$<salt>$<hash>` (base64url): self-describing, so the cost can rise later. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await derive(password, salt, PARAMS, KEY_LENGTH)
  return [
    PREFIX,
    PARAMS.N,
    PARAMS.r,
    PARAMS.p,
    salt.toString('base64url'),
    key.toString('base64url')
  ].join('$')
}

/** `false` for a wrong password and for a malformed hash: a corrupt file never lets anyone in. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== PREFIX) return false
  const [N, r, p] = parts.slice(1, 4).map(Number)
  const salt = Buffer.from(parts[4], 'base64url')
  const expected = Buffer.from(parts[5], 'base64url')
  if (![N, r, p].every(Number.isSafeInteger) || !salt.length || !expected.length) return false
  try {
    const actual = await derive(password, salt, { N, r, p }, expected.length)
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
