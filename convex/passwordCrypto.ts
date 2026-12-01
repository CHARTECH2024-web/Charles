// Password hashing with the Web Crypto API (PBKDF2-SHA256, random salt).
// Plain helpers: not Convex functions.

const ITERATIONS = 100_000
const KEY_BITS = 256

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128

function toB64(bytes: Uint8Array): string {
  let bin = ""
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function derive(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    key,
    KEY_BITS,
  )
  return new Uint8Array(bits)
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(password, salt, ITERATIONS)
  return `pbkdf2$${ITERATIONS}$${toB64(salt)}$${toB64(hash)}`
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, iterRaw, saltB64, hashB64] = stored.split("$")
  if (scheme !== "pbkdf2" || !iterRaw || !saltB64 || !hashB64) return false
  const iterations = Number(iterRaw)
  if (!Number.isInteger(iterations) || iterations < 10_000) return false
  const actual = await derive(password, fromB64(saltB64), iterations)
  return constantTimeEqual(actual, fromB64(hashB64))
}

/** Spend the same time as a real check when the account does not exist. */
export async function burnTime(password: string): Promise<void> {
  await derive(password, new Uint8Array(16), ITERATIONS)
}
