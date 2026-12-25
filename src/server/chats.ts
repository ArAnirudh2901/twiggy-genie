import { randomUUID } from 'node:crypto'
import { and, desc, eq, gt, isNull, lt, not, notInArray, or, sql } from 'drizzle-orm'
import { getDish } from '@/domain/catalog'
import { INCOGNITO_MS, type Cart, type Session } from './auth'
import { cartLine } from './commerce'
import { atomic, steady, type Db } from './db/client'
import { carts, conversations, orders, users } from './db/schema'
import { AppError } from './errors'
import { log } from './log'

export interface ChatRow { id: string; title: string | null; restaurant: string | null; items: number; to_pay: number; order_id: string | null; updated_at: string }
export interface OpenChat { id: string; cart: Cart }
export const CHATS_SHOWN = 50
const RESUME_MS = 6 * 3_600_000
const noItems = sql`${carts.items} = '[]'::jsonb`
const mine = (userId: string) => and(eq(conversations.userId, userId), not(carts.incognito))

/** Starts a chat with a cart of its own. An unused chat is handed back instead of piling up, and the first chat takes the main cart. `used` names chats the page has already written in, in case that message is still on its way here. */
export async function startChat(db: Db, userId: string, incognito = false, used: string[] = []): Promise<OpenChat> {
  return steady(() => atomic(db, async (tx, last) => {
    const [, [blank], [spare]] = await Promise.all([
      // One at a time per person, so two tabs cannot both claim the main cart.
      tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update'),
      tx.select({ id: conversations.id, cart: carts }).from(conversations).innerJoin(carts, eq(carts.id, conversations.cartId)).where(and(mine(userId), noItems, isNull(conversations.title), used.length ? notInArray(conversations.id, used) : undefined)).limit(1),
      tx.select({ cart: carts }).from(carts).leftJoin(conversations, eq(conversations.cartId, carts.id)).where(and(eq(carts.userId, userId), carts.main, sql`${conversations.id} is null`)),
    ])
    const id = randomUUID(), cartId = randomUUID(), updatedAt = new Date()
    if (!incognito && blank) { await last(tx.update(carts).set({ updatedAt }).where(eq(carts.id, blank.cart.id))); return { id: blank.id, cart: { ...blank.cart, updatedAt } } }
    if (!incognito && spare) { await last(tx.insert(conversations).values({ id, userId, cartId: spare.cart.id })); return { id, cart: spare.cart } }
    const [[cart]] = await last(tx.insert(carts).values({ id: cartId, userId, incognito }).returning(), tx.insert(conversations).values({ id, userId, cartId }))
    return { id, cart: cart! }
  }))
}
export const openChat = async (db: Db, userId: string, incognito = false, used: string[] = []): Promise<string> => (await startChat(db, userId, incognito, used)).id
/** Where to pick up again: the last chat used today, or one that still has food in its tiffin. */
export async function recentChat(db: Db, userId: string, now = new Date()): Promise<OpenChat | undefined> {
  const [c] = await db.select({ id: conversations.id, cart: carts }).from(conversations).innerJoin(carts, eq(carts.id, conversations.cartId)).where(and(mine(userId), or(gt(carts.updatedAt, new Date(now.getTime() - RESUME_MS)), not(noItems)))).orderBy(desc(carts.updatedAt)).limit(1)
  return c
}
/** Incognito chats are never listed. */
export async function listChats(db: Db, { user, ...earned }: Pick<Session, 'user' | 'orders' | 'coupon'>): Promise<ChatRow[]> {
  const rows = await db.select({
    id: conversations.id, title: conversations.title, items: carts.items, restaurantId: carts.restaurantId, updatedAt: carts.updatedAt,
    orderId: sql<string | null>`(select ${orders.id} from ${orders} where ${orders.cartId} = ${carts.id} order by ${orders.placedAt} desc limit 1)`,
  }).from(conversations).innerJoin(carts, eq(carts.id, conversations.cartId)).where(mine(user.id)).orderBy(desc(carts.updatedAt)).limit(CHATS_SHOWN)
  return rows.map(r => ({ id: r.id, title: r.title ?? (r.items[0] && getDish(r.items[0].dishId)?.baseName) ?? null, ...cartLine(r, earned), order_id: r.orderId, updated_at: r.updatedAt.toISOString() }))
}
export type Talk = Pick<typeof conversations.$inferSelect, 'title' | 'state'>
const TURN_LEASE_MS = 60_000
/**
 * Lets one message at a time into a chat, on any server, so two tabs cannot both act on the same talk. The lease runs out by itself if a server dies.
 * Returns what was said so far, and the cart version, because an earlier message may have changed the cart since the caller was signed in.
 */
export async function claimTurn(db: Db, userId: string, id: string, now = new Date()): Promise<{ cartVersion: number; talk: Talk; release: () => Promise<unknown> }> {
  const until = new Date(now.getTime() + TURN_LEASE_MS)
  const [c] = await db.update(conversations).set({ busyUntil: until }).where(and(eq(conversations.id, id), eq(conversations.userId, userId), or(isNull(conversations.busyUntil), lt(conversations.busyUntil, now))))
    .returning({ title: conversations.title, state: conversations.state, cartVersion: sql<number>`(select c.version from carts c where c.id = ${conversations.cartId})` })
  if (!c) throw new AppError('BUSY', 'Genie is still answering your last message in this chat. Give it a moment.')
  return { cartVersion: c.cartVersion, talk: { title: c.title, state: c.state }, release: () => steady(async () => db.update(conversations).set({ busyUntil: null }).where(and(eq(conversations.id, id), eq(conversations.busyUntil, until)))).catch(e => log('warn', 'turn lease not released', {}, e)) }
}
/** Removes the talk, the cart and every confirmation made from it. Orders stay. The main cart is emptied instead, because outside clients use it too. */
export async function deleteChat(db: Db, userId: string, id: string) {
  await db.transaction(async tx => {
    const [c] = await tx.select({ cartId: carts.id, main: carts.main }).from(conversations).innerJoin(carts, eq(carts.id, conversations.cartId)).where(and(eq(conversations.id, id), eq(conversations.userId, userId)))
    if (!c) throw new AppError('CHAT_GONE', 'That chat has closed already.')
    if (!c.main) { await tx.delete(carts).where(eq(carts.id, c.cartId)); return }
    await tx.update(carts).set({ items: [], restaurantId: null, maxTotal: null, maxEta: null, avoidAllergens: [], diet: null, kitchen: null, version: sql`${carts.version} + 1` }).where(eq(carts.id, c.cartId))
    await tx.delete(conversations).where(eq(conversations.id, id))
  })
}
/** A closed incognito chat already refuses to open. This removes what is left of it, whoever it belonged to. */
export const sweepIncognito = (db: Db, now = new Date()) => db.delete(carts).where(and(carts.incognito, lt(carts.updatedAt, new Date(now.getTime() - INCOGNITO_MS))))
const SWEEP_EVERY_MS = 10 * 60_000
let swept = 0
/** Between two nightly clean-ups, each server also does this now and then, so nothing waits on it. */
export async function sweepNowAndThen(db: Db, now = Date.now()) {
  if (now - swept < SWEEP_EVERY_MS) return
  swept = now
  await sweepIncognito(db).catch(e => log('error', 'incognito sweep failed', {}, e))
}
