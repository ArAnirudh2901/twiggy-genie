import { createHash, createPublicKey, randomBytes, verify, type KeyObject } from 'node:crypto'
import { and, asc, eq, gt, isNull, lt, lte, or } from 'drizzle-orm'
import { z } from 'zod'
import { SITE } from '@/site'
import type { User } from './auth'
import { atomic, isTaken, type Db } from './db/client'
import { passkeyChallenges, passkeys, users } from './db/schema'
import { AppError } from './errors'

/**
 * Passkeys (WebAuthn). The browser asks for a fingerprint, a face or a PIN and only then signs our challenge, together with the address of the page.
 * So an answer proves that the person was there, and one made on a copy of this site is worthless here.
 */
export const RP = new URL(SITE).hostname
const CHALLENGE_MS = 10 * 60_000, MOST = 10, PRESENT = 1, VERIFIED = 4, HAS_KEY = 64
/** Someone who lost a passkey can remove it without it, but only after a day. The owner sees that on their profile and can stop it. */
export const LOST_MS = 24 * 3_600_000

const b64 = (max: number) => z.string().regex(/^[\w-]+$/).max(max)
/** What a passkey signed. */
export const signedInput = z.object({ id: b64(1400), client: b64(4000), data: b64(4000), signature: b64(1400) })
/** What the browser returns when it makes a new passkey. */
export const madeInput = z.object({ id: b64(1400), client: b64(4000), data: b64(8000), key: b64(2000) })
export type SignedAnswer = z.infer<typeof signedInput>
export type MadeAnswer = z.infer<typeof madeInput>
/** What a page needs to ask the browser. `keys` is empty when the person has no passkey yet and has to make one. */
export interface Ceremony { challenge: string; rp: string; user: { id: string; name: string }; keys: string[] }

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest(), raw = (s: string) => Buffer.from(s, 'base64url')
const no = (message = 'That passkey did not work. Try again.') => new AppError('PASSKEY', message)
const alive = (userId: string, now: Date) => and(eq(passkeys.userId, userId), or(isNull(passkeys.removeAt), gt(passkeys.removeAt, now)))

/** Reads what the browser signed. Anything made for another page, another purpose or another question stops here. */
function readClient(client: string, type: 'webauthn.get' | 'webauthn.create'): string {
  let c: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown } | null = null
  try { c = JSON.parse(raw(client).toString('utf8')) } catch { /* refused below */ }
  if (!c || c.type !== type || c.origin !== SITE || c.crossOrigin === true || typeof c.challenge !== 'string') throw no()
  return c.challenge
}
function readData(data: string): { flags: number; counter: number; all: Buffer } {
  const all = raw(data)
  if (all.length < 37 || !all.subarray(0, 32).equals(sha(RP)) || (all[32]! & (PRESENT | VERIFIED)) !== (PRESENT | VERIFIED)) throw no()
  return { flags: all[32]!, counter: all.readUInt32BE(33), all }
}
function readKey(key: string): KeyObject {
  try {
    const k = createPublicKey({ key: raw(key), format: 'der', type: 'spki' }), d = k.asymmetricKeyDetails
    if ((k.asymmetricKeyType === 'ec' && d?.namedCurve === 'prime256v1') || (k.asymmetricKeyType === 'rsa' && (d?.modulusLength ?? 0) >= 2048)) return k
  } catch { /* refused below */ }
  throw no('This passkey is of a kind that Twiggy cannot check. Try another device or password manager.')
}

export const passkeysOf = (db: Db, userId: string, now = new Date()) => db.select({ id: passkeys.id, label: passkeys.label, createdAt: passkeys.createdAt, lastUsedAt: passkeys.lastUsedAt, removeAt: passkeys.removeAt }).from(passkeys).where(alive(userId, now)).orderBy(asc(passkeys.createdAt))
export const ceremony = (user: Pick<User, 'id' | 'email' | 'name'>, challenge: string, keys: string[]): Ceremony => ({ challenge, rp: RP, user: { id: Buffer.from(user.id.replaceAll('-', ''), 'hex').toString('base64url'), name: user.email ?? user.name }, keys })

/** Checks an answer from one of this person's own passkeys. A key that counts its uses must count upwards, or a copy of it exists. */
export async function checkSigned(db: Db, userId: string, a: SignedAnswer, challenge: string, now = new Date()): Promise<void> {
  if (readClient(a.client, 'webauthn.get') !== challenge) throw no()
  const { counter, all } = readData(a.data), [k] = await db.select().from(passkeys).where(and(eq(passkeys.id, a.id), alive(userId, now)))
  if (!k) throw no('That passkey does not belong to this account.')
  if (!verify('sha256', Buffer.concat([all, sha(raw(a.client))]), readKey(k.publicKey), raw(a.signature))) throw no()
  // Someone who has it did not lose it.
  const [used] = await db.update(passkeys).set({ counter, lastUsedAt: now, removeAt: null }).where(and(eq(passkeys.id, k.id), counter ? lt(passkeys.counter, counter) : eq(passkeys.counter, 0))).returning({ id: passkeys.id })
  if (!used) throw no('That passkey was used in an unexpected order, so it may have been copied. Use another one, or remove it in your profile.')
}
/** Saves a new passkey. The first one is taken on the word of the logged-in browser. `trusted` means that an older passkey allowed this one. */
export async function saveMade(db: Db, userId: string, m: MadeAnswer, challenge: string, label: string, trusted: boolean, now = new Date()): Promise<void> {
  if (readClient(m.client, 'webauthn.create') !== challenge) throw no()
  const { flags, counter, all } = readData(m.data), id = raw(m.id), size = flags & HAS_KEY && all.length > 55 ? all.readUInt16BE(53) : 0
  if (!size || !all.subarray(55, 55 + size).equals(id)) throw no()
  readKey(m.key)
  await atomic(db, async tx => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update')
    await tx.delete(passkeys).where(and(eq(passkeys.userId, userId), lte(passkeys.removeAt, now)))
    const have = await passkeysOf(tx, userId, now)
    if (have.length && !trusted) throw new AppError('CONFLICT', 'This account already has a passkey. Use that one.')
    if (have.length >= MOST) throw new AppError('QUANTITY_LIMIT', `One account can hold ${MOST} passkeys. Remove one first.`)
    await tx.insert(passkeys).values({ id: m.id, userId, publicKey: m.key, counter, label, createdAt: now })
  }).catch(e => { throw isTaken(e, 'passkeys_pkey') ? new AppError('CONFLICT', 'That passkey is already saved.') : e })
}

/** Everything the profile shows about passkeys, with a fresh challenge for the next change. */
export async function passkeyPage(db: Db, userId: string, now = new Date()) {
  const challenge = randomBytes(32).toString('base64url')
  const [user] = await db.select({ id: users.id, email: users.email, name: users.name, always: users.passkeyAlways }).from(users).where(eq(users.id, userId))
  if (!user) throw new AppError('UNAUTHORISED', 'Please log in.')
  await db.delete(passkeyChallenges).where(and(eq(passkeyChallenges.userId, userId), lt(passkeyChallenges.expiresAt, now)))
  await db.insert(passkeyChallenges).values({ hash: sha(challenge).toString('hex'), userId, expiresAt: new Date(now.getTime() + CHALLENGE_MS) })
  const have = await passkeysOf(db, userId, now)
  return { ask: ceremony(user, challenge, have.map(k => k.id)), always: user.always, passkeys: have.map(k => ({ id: k.id, label: k.label, added: k.createdAt.toISOString(), last_used: k.lastUsedAt?.toISOString() ?? null, remove_at: k.removeAt?.toISOString() ?? null })) }
}
export type PasskeyPage = Awaited<ReturnType<typeof passkeyPage>>
/** A challenge works once, for the person it was made for. */
async function take(db: Db, userId: string, client: string, type: 'webauthn.get' | 'webauthn.create', now: Date): Promise<string> {
  const challenge = readClient(client, type), [c] = await db.delete(passkeyChallenges).where(and(eq(passkeyChallenges.hash, sha(challenge).toString('hex')), eq(passkeyChallenges.userId, userId))).returning()
  if (!c || c.expiresAt <= now) throw no('That took too long. Try again.')
  return challenge
}

export const passkeyChange = z.discriminatedUnion('do', [
  z.object({ do: z.literal('add'), made: madeInput, by: signedInput.optional() }), z.object({ do: z.literal('remove'), id: b64(1400), by: signedInput.optional() }),
  z.object({ do: z.literal('keep'), id: b64(1400) }), z.object({ do: z.literal('always'), on: z.boolean(), by: signedInput.optional() }),
])
/** Whatever weakens the protection needs a passkey the person already has. Removing one without it takes a day. */
export async function changePasskeys(db: Db, userId: string, c: z.infer<typeof passkeyChange>, label: string, now = new Date()): Promise<void> {
  let challenge: string | null = null
  if ('by' in c && c.by) { challenge = await take(db, userId, c.by.client, 'webauthn.get', now); await checkSigned(db, userId, c.by, challenge, now) }
  const mine = (id: string) => and(eq(passkeys.id, id), alive(userId, now)), gone = () => new AppError('NOT_FOUND', 'That passkey is not on this account.')
  if (c.do === 'add') return saveMade(db, userId, c.made, challenge ?? (await take(db, userId, c.made.client, 'webauthn.create', now)), label, !!challenge, now)
  if (c.do === 'keep') { if (!(await db.update(passkeys).set({ removeAt: null }).where(mine(c.id)).returning({ id: passkeys.id })).length) throw gone(); return }
  if (c.do === 'remove') {
    // Asking again does not start the day again, and cannot make it shorter.
    const [r] = challenge ? await db.delete(passkeys).where(mine(c.id)).returning({ id: passkeys.id }) : await db.update(passkeys).set({ removeAt: new Date(now.getTime() + LOST_MS) }).where(and(mine(c.id), isNull(passkeys.removeAt))).returning({ id: passkeys.id })
    if (!r && !(!challenge && (await db.select({ id: passkeys.id }).from(passkeys).where(mine(c.id))).length)) throw gone()
    return
  }
  const have = (await passkeysOf(db, userId, now)).length
  if (c.on && !have) throw no('Make a passkey first.')
  if (!c.on && have && !challenge) throw no('Turning this off needs your passkey.')
  await db.update(users).set({ passkeyAlways: c.on }).where(eq(users.id, userId))
}
