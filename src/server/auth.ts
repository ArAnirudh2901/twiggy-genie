import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { and, eq, gt, inArray, isNull, ne, or, sql, type SQLWrapper } from 'drizzle-orm'
import { z } from 'zod'
import { normaliseAllergens } from '@/domain/allergens'
import { pinInCity } from '@/domain/geo'
import { CITIES, DIETS, KITCHENS, type City, type Diet } from '@/domain/types'
import { atomic, isTaken, steady, together, type Db } from './db/client'
import { carts, conversations, orderEvents, orders, tokens, users } from './db/schema'
import { AppError } from './errors'
import { hasGoogle, type GoogleUser } from './google'
import { assertNotBlocked, hit, settle, type LimitName, type Quota } from './limits'

const DAY = 86_400_000
const LIFETIME = { session: 30 * DAY, mcp: 90 * DAY, eval: 2 * DAY, group: DAY / 4 } as const
export type TokenKind = keyof typeof LIFETIME
export type User = typeof users.$inferSelect
export type Cart = typeof carts.$inferSelect
/** An incognito chat closes after an hour without use. */
export const INCOGNITO_MS = 3_600_000
/** `orders` counts orders that were not cancelled. Every fifth one earns an offer. Incognito orders are neither counted nor rewarded. */
export interface Session { user: User; cart: Cart; orders: number; kind: TokenKind; expiresAt: Date }

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')
const derive = (password: string, salt: Buffer) => new Promise<Buffer>((ok, no) => scrypt(password, salt, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 2 ** 26 }, (e, k) => (e ? no(e) : ok(k))))
export async function hashPassword(password: string) { const salt = randomBytes(16); return `${salt.toString('base64url')}.${(await derive(password, salt)).toString('base64url')}` }
async function checkPassword(password: string, stored: string) {
  const [salt, key] = stored.split('.').map(s => Buffer.from(s, 'base64url'))
  return timingSafeEqual(await derive(password, salt!), key!)
}
const DECOY = `${Buffer.alloc(16).toString('base64url')}.${Buffer.alloc(32).toString('base64url')}`

const lower = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_-]+/g, '') : v)
const DIET_ALIASES: Record<string, Diet> = { vegetarian: 'veg', nonvegetarian: 'nonveg', egg: 'eggetarian', eggitarian: 'eggetarian', none: 'nonveg', any: 'nonveg', vegan: 'veg' }
const diet = z.preprocess(v => { const k = lower(v); return typeof k === 'string' ? (DIET_ALIASES[k] ?? k) : k }, z.enum(DIETS))
const city = z.preprocess(v => { const k = lower(v); return CITIES.find(c => c.toLowerCase() === (k === 'bangalore' ? 'bengaluru' : k === 'newdelhi' ? 'delhi' : k)) ?? v }, z.enum(CITIES))
const profile = {
  diet, city, allergens: z.array(z.string().max(60)).max(20).nullish().transform(a => normaliseAllergens(a ?? [])),
  kitchen: z.enum(KITCHENS).nullish().transform(k => k ?? 'any'),
  budget: z.number().positive().max(100_000).nullish().transform(b => (b ? Math.max(1, Math.round(b)) : null)),
  address: z.string().trim().max(200).nullish(), lat: z.number().nullish(), lng: z.number().nullish(),
}
export const evalProfile = z.object({ ...profile, diet: diet.default('nonveg'), city: city.default('Bengaluru') })
export const profileInput = z.object({ ...profile, name: z.string().trim().min(1).max(60), address: z.string().trim().min(5).max(200) })
export const signUpInput = profileInput.extend({ email: z.email().max(200).transform(e => e.toLowerCase()), password: z.string().min(10, 'Use at least 10 characters.').max(200) })
export const passwordInput = z.object({ current: z.string().max(200), password: signUpInput.shape.password })
export const logInInput = z.object({ email: z.string().max(200).transform(e => e.trim().toLowerCase()), password: z.string().max(200) })

const place = (p: { city: City; address?: string | null; lat?: number | null; lng?: number | null }) => ({ address: p.address || `${p.city} city centre`, ...pinInCity(p.city, { lat: p.lat ?? NaN, lng: p.lng ?? NaN }) })
const rulesOf = (p: Omit<z.infer<typeof evalProfile>, 'name'>) => ({ diet: p.diet, allergens: p.allergens, city: p.city, budget: p.budget, kitchen: p.kitchen, ...place(p) })

function newToken(userId: string, kind: TokenKind, now = new Date(), cartId?: string) {
  const token = `twg_${kind}_${randomBytes(32).toString('base64url')}`
  return { token, row: { hash: hashToken(token), userId, kind, cartId, expiresAt: new Date(now.getTime() + LIFETIME[kind]) } }
}
export async function issueToken(db: Db, userId: string, kind: TokenKind, now?: Date, cartId?: string) {
  const { token, row } = newToken(userId, kind, now, cartId)
  await db.insert(tokens).values(row)
  return token
}
const orTaken = (e: unknown) => (isTaken(e, 'users_email_unique') || isTaken(e, 'users_google_id_unique') ? new AppError('EMAIL_TAKEN', 'That email already has an account. Log in instead.') : e)
async function createUser(db: Db, values: typeof users.$inferInsert, kind: TokenKind) {
  const userId = randomUUID(), { token, row } = newToken(userId, kind)
  try {
    await atomic(db, (tx, last) => last(tx.insert(users).values({ ...values, id: userId }), tx.insert(carts).values({ userId, main: true }), tx.insert(tokens).values(row)))
  } catch (e) { throw orTaken(e) }
  return { userId, token }
}
export async function signUp(db: Db, input: z.infer<typeof signUpInput>) {
  const { password, email, name, ...p } = input
  return createUser(db, { email, name, passwordHash: await hashPassword(password), ...rulesOf(p) }, 'session')
}
/** Turns a guest into an account in place, so the chats, orders and tiffin stay. The guest's earlier logins end. With a new address, a bill shown before cannot be placed any more. */
async function claimGuest(db: Db, userId: string, values: Partial<typeof users.$inferInsert>) {
  const { token, row } = newToken(userId, 'session')
  try {
    await atomic(db, async (tx, last) => {
      const [kept] = await tx.update(users).set(values).where(and(eq(users.id, userId), isNull(users.email))).returning({ id: users.id })
      if (!kept) throw new AppError('EMAIL_TAKEN', 'This account is already saved. Log in instead.')
      await last(tx.delete(tokens).where(and(eq(tokens.userId, userId), eq(tokens.kind, 'session'))), tx.insert(tokens).values(row), ...(values.address ? [tx.update(carts).set({ version: sql`${carts.version} + 1` }).where(eq(carts.userId, userId))] : []))
    })
  } catch (e) { throw orTaken(e) }
  return { userId, token }
}
export async function keepGuest(db: Db, userId: string, { password, email, name, ...p }: z.infer<typeof signUpInput>) {
  return claimGuest(db, userId, { email, name, passwordHash: await hashPassword(password), ...rulesOf(p) })
}
/** An account for someone Google has vouched for. Their food rules come from a form, because a guess could hurt them. */
export const signUpGoogle = (db: Db, g: GoogleUser, p: z.infer<typeof evalProfile>) => createUser(db, { email: g.email, name: g.name, googleId: g.sub, ...rulesOf(p) }, 'session')
export type GoogleOutcome = { token: string; how: 'back' | 'linked' | 'kept' } | { how: 'new' }
/**
 * Google's id for a person never changes, so that decides who they are, not the email.
 * An older password account with the same email is joined only if Google runs that mailbox. Nobody ever proved that they own the address of a password account,
 * so its password and every login made with it end here. Otherwise a stranger could sign up with your email first and keep a way in.
 */
export async function enterGoogle(db: Db, g: GoogleUser, guest: User | null, keep: boolean): Promise<GoogleOutcome> {
  const found = await db.select({ id: users.id, googleId: users.googleId }).from(users).where(or(eq(users.googleId, g.sub), eq(users.email, g.email))), mine = found.find(u => u.googleId === g.sub), old = found[0]
  if (old && guest && keep) throw new AppError('EMAIL_TAKEN', 'That Google account already has a Twiggy account.')
  if (mine) return { token: await issueToken(db, mine.id, 'session'), how: 'back' }
  if (old) {
    if (old.googleId || !g.owned) throw new AppError('EMAIL_TAKEN', 'That email already has an account.')
    const { token, row } = newToken(old.id, 'session')
    await atomic(db, async (tx, last) => {
      const [joined] = await tx.update(users).set({ googleId: g.sub, passwordHash: null }).where(and(eq(users.id, old.id), isNull(users.googleId))).returning({ id: users.id })
      if (!joined) throw new AppError('EMAIL_TAKEN', 'That email already has an account.')
      await last(tx.delete(tokens).where(eq(tokens.userId, old.id)), tx.insert(tokens).values(row))
    })
    return { token, how: 'linked' }
  }
  if (!guest) return { how: 'new' }
  return { token: (await claimGuest(db, guest.id, { email: g.email, name: g.name, googleId: g.sub })).token, how: 'kept' }
}
export const createEvalUser = (db: Db, p: z.infer<typeof evalProfile>) => createUser(db, { name: 'Eval user', isEval: true, ...rulesOf(p) }, 'eval')
/** A real account without an email, so people can try Genie before signing up. */
export const createGuest = (db: Db, p: z.infer<typeof evalProfile>) => createUser(db, { name: 'Guest', ...rulesOf(p) }, 'session')
export async function logIn(db: Db, input: z.infer<typeof logInInput>) {
  const [u] = await db.select({ id: users.id, hash: users.passwordHash }).from(users).where(eq(users.email, input.email))
  const ok = await checkPassword(input.password, u?.hash ?? DECOY)
  if (!u?.hash || !ok) throw new AppError('BAD_LOGIN', `Email or password is wrong.${hasGoogle() ? ' If you joined with Google, use the Google button.' : ''}`)
  return { userId: u.id, token: await issueToken(db, u.id, 'session') }
}
/** Ends every other way in, Claude and Cursor included, because whoever got in once may have left a token behind. */
const endOthers = (db: Db, userId: string, token: string) => db.delete(tokens).where(and(eq(tokens.userId, userId), ne(tokens.hash, hashToken(token))))
export const logOutOthers = async (db: Db, userId: string, token: string) => { await endOthers(db, userId, token) }
/** Deletes the person and, through the foreign keys, everything that belongs to them. An account with a password asks for it, so an unlocked phone is not enough. */
export async function deleteAccount(db: Db, user: User, password = '') {
  if (user.passwordHash && !(await checkPassword(password, user.passwordHash))) throw new AppError('BAD_LOGIN', 'That password is wrong. Nothing was deleted.')
  await db.delete(users).where(eq(users.id, user.id))
}
/** A password is often changed when someone else may know it. */
export async function changePassword(db: Db, user: User, token: string, input: z.infer<typeof passwordInput>) {
  if (!user.passwordHash || !(await checkPassword(input.current, user.passwordHash))) throw new AppError('BAD_LOGIN', 'Your current password is wrong.')
  const passwordHash = await hashPassword(input.password)
  await atomic(db, (tx, last) => last(
    tx.update(users).set({ passwordHash }).where(eq(users.id, user.id)),
    endOthers(tx, user.id, token),
  ))
}
export const orderCount = (userId: SQLWrapper) => sql<number>`(select count(*)::int from ${orders} where ${orders.userId} = ${userId} and not ${orders.private} and not exists (select 1 from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${orderEvents.status} = 'CANCELLED'))`
/** Tokens hold 256 random bits, so guessing one is hopeless. Anything of another shape is refused without asking the database. */
const TOKEN_SHAPE = /^twg_[a-z]+_[\w-]{43}$/
const ALL_KINDS: readonly TokenKind[] = ['session', 'mcp', 'eval']
/** What other programs may send as a bearer token. A browser's login is not one of them, so a copied cookie does not open the API. */
export const APP_TOKENS: readonly TokenKind[] = ['mcp', 'eval']
/**
 * One query returns the caller, their food rules and a cart, always fresh, for every request.
 * The cart is the chat's when a chat is named, the shared one for a group link, and otherwise the main cart.
 */
async function lookUp(db: Db, hash: string, now: Date, chat?: string | null) {
  const cartId = chat ? sql`(select ${conversations.cartId} from ${conversations} where ${conversations.id} = ${chat} and ${conversations.userId} = ${users.id})` : sql`coalesce(${tokens.cartId}, (select m.id from carts m where m.user_id = ${users.id} and m.main))`
  const [row] = await db.select({ user: users, cart: carts, orders: orderCount(users.id), kind: tokens.kind, expiresAt: tokens.expiresAt }).from(tokens).innerJoin(users, eq(users.id, tokens.userId)).leftJoin(carts, eq(carts.id, cartId)).where(and(eq(tokens.hash, hash), gt(tokens.expiresAt, now)))
  return row
}
function sessionOf(row: Awaited<ReturnType<typeof lookUp>>, allow: readonly TokenKind[], now: Date): Session | null {
  if (!row || !allow.includes(row.kind)) return null
  const { cart } = row
  if (!cart || (cart.incognito && now.getTime() - cart.updatedAt.getTime() > INCOGNITO_MS)) throw new AppError('CHAT_GONE', 'That chat has closed. Start a new one.')
  return { ...row, cart, orders: cart.incognito ? 0 : row.orders }
}
export async function authenticate(db: Db, token: string | null | undefined, allow = ALL_KINDS, now = new Date(), chat?: string | null): Promise<Session | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null
  return sessionOf(await steady(() => lookUp(db, hashToken(token), now, chat)), allow, now)
}
/** Signs the caller in and counts the request against a limit, in one trip. A caller over the limit is refused by this server without asking the database again. */
export async function admit(db: Db, token: string | null | undefined, limit: LimitName, allow = ALL_KINDS, chat?: string | null, now = new Date()): Promise<{ session: Session; quota: Quota } | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null
  const hash = hashToken(token), at = now.getTime()
  assertNotBlocked(limit, hash, at)
  const [row, hits] = await steady(() => together(db, one => {
    const owner = one.select({ who: sql<string>`${tokens.userId}::text`.as('who') }).from(tokens).where(and(eq(tokens.hash, hash), gt(tokens.expiresAt, now), inArray(tokens.kind, [...allow])))
    return Promise.all([lookUp(one, hash, now, chat), hit(one, limit, owner, at)])
  }))
  if (!row || !allow.includes(row.kind)) return null
  const quota = await settle(db, limit, row.user.id, hits, at, hash), session = sessionOf(row, allow, now)
  return session && { session, quota }
}
export const revokeToken = (db: Db, token: string) => db.delete(tokens).where(eq(tokens.hash, hashToken(token)))
export const revokeKind = (db: Db, userId: string, kind: TokenKind, cartId?: string) => db.delete(tokens).where(and(eq(tokens.userId, userId), eq(tokens.kind, kind), cartId ? eq(tokens.cartId, cartId) : undefined))
/** Changing the profile also bumps the cart version, so an old preview cannot be placed under new rules. */
export async function updateProfile(db: Db, userId: string, p: z.infer<typeof profileInput>) {
  await atomic(db, (tx, last) => last(
    tx.update(users).set({ name: p.name, ...rulesOf(p) }).where(eq(users.id, userId)),
    tx.update(carts).set({ version: sql`${carts.version} + 1` }).where(eq(carts.userId, userId)),
  ))
}
