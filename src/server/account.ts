import { and, asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDish, getRestaurant, twinsOf } from '@/domain/catalog'
import type { Memory } from './agent/context'
import type { Session, User } from './auth'
import { isLive, readOrders, recentOrders, type OrderView } from './commerce'
import { together, type Db } from './db/client'
import { carts, conversations, coupons, oauthGrants, orderEvents, orderItems, orders, passkeys, plans, users } from './db/schema'
import { AppError } from './errors'
import { indiaDay } from './plan'

const MOST_MARKED = 300, PAGE = 12
export const tasteInput = z.object({ dish_id: z.string().regex(/^D\d{4}$/), verdict: z.enum(['loved', 'disliked']).nullable() })
/** One dish holds one verdict. Both lists change in a single statement, so two taps at once cannot leave it in both. */
export async function setTaste(db: Db, user: User, { dish_id, verdict }: z.infer<typeof tasteInput>) {
  if (!getDish(dish_id)) throw new AppError('NOT_FOUND', 'That dish is not on any menu.')
  if (verdict && user[verdict].length >= MOST_MARKED) throw new AppError('QUANTITY_LIMIT', `You can mark up to ${MOST_MARKED} dishes. Unmark one first.`)
  const twins = sql`${`{${twinsOf(dish_id).join()}}`}::text[]`, next = (which: 'loved' | 'disliked') => { const rest = sql`array(select x from unnest(${users[which]}) x where x <> all(${twins}))`; return verdict === which ? sql`${rest} || ${`{${dish_id}}`}::text[]` : rest }
  const [row] = await db.update(users).set({ loved: next('loved'), disliked: next('disliked') }).where(eq(users.id, user.id)).returning({ loved: users.loved, disliked: users.disliked })
  if (!row) throw new AppError('UNAUTHORISED', 'Please log in.')
  return { loved: row.loved.flatMap(twinsOf), disliked: row.disliked.flatMap(twinsOf) }
}

const notCancelled = sql`not exists (select 1 from ${orderEvents} e where e.order_id = ${orders.id} and e.status = 'CANCELLED')`
/** Orders, newest first, one page at a time. `before` is the last order id of the page before. Incognito orders are never here. */
export async function pastOrders(db: Db, { user }: Pick<Session, 'user'>, before?: string, now = new Date()) {
  const month = `${indiaDay(now).slice(0, 7)}-01T00:00:00+05:30`, mine = and(eq(orders.userId, user.id), eq(orders.private, false))
  const older = before ? sql`(${orders.placedAt}, ${orders.id}) < (select p.placed_at, p.id from orders p where p.id = ${before} and p.user_id = ${user.id})` : undefined
  const [list, [sum]] = await together(db, one => Promise.all([
    readOrders(one, user.id, and(eq(orders.private, false), older), PAGE + 1, now),
    one.select({ count: sql<number>`count(*)::int`, spent: sql<number>`coalesce(sum(${orders.total}), 0)::int`, saved: sql<number>`coalesce(sum(${orders.discount}), 0)::int` }).from(orders).where(and(mine, sql`${orders.placedAt} >= ${month}::timestamptz`, notCancelled)),
  ])), page = list.slice(0, PAGE)
  const lines = page.length ? await db.select().from(orderItems).where(sql`${orderItems.orderId} = any(${`{${page.map(o => o.order_id).join()}}`}::text[])`).orderBy(asc(orderItems.line)) : []
  const byOrder = Map.groupBy(lines, l => l.orderId)
  return { orders: page.map(o => ({ ...o, dishes: (byOrder.get(o.order_id) ?? []).map(l => ({ dish_id: l.dishId, name: l.name, quantity: l.qty, unit_price: l.unitPrice, added_by: l.addedBy })) })), more: list.length > PAGE, month: sum! }
}
export type PastOrders = Awaited<ReturnType<typeof pastOrders>>

/** The little the front page needs to greet someone: a first name, an order on its way and the last one that can be had again. */
export async function greet(db: Db, s: Pick<Session, 'user' | 'cart'>, now = new Date()) {
  const list = await recentOrders(db, s, 5, now), short = (o: OrderView) => ({ order_id: o.order_id, status: o.status, restaurant: o.restaurant.name, total: o.total, items: o.items })
  const live = list.find(isLive), again = list.find(o => { const r = getRestaurant(o.restaurant.id); return o.status === 'DELIVERED' && r?.isOpen && r.city === s.user.city })
  return { member: !!s.user.email, name: s.user.email ? s.user.name.split(/\s+/)[0]!.slice(0, 20) : null, live: live ? short(live) : null, again: again ? short(again) : null }
}
export type Greeting = Awaited<ReturnType<typeof greet>>

/** Everything kept about a person, for them to keep. Incognito orders are only counted, because this file may be opened on a shared computer. */
export async function takeout(db: Db, { user }: Pick<Session, 'user'>, now = new Date()) {
  const [placed, [hidden], talks, planned, apps, earned, keys] = await together(db, one => Promise.all([
    readOrders(one, user.id, eq(orders.private, false), 5000, now),
    one.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.userId, user.id), orders.private)),
    one.select({ title: conversations.title, state: conversations.state, last_used: carts.updatedAt }).from(conversations).innerJoin(carts, eq(carts.id, conversations.cartId)).where(and(eq(conversations.userId, user.id), eq(carts.incognito, false))).orderBy(desc(carts.updatedAt)).limit(2000),
    one.select({ day: plans.day, dish: plans.dishId, max_price: plans.maxPrice }).from(plans).where(eq(plans.userId, user.id)).orderBy(asc(plans.day)),
    one.select({ name: oauthGrants.clientName, returns_to: oauthGrants.clientHost, since: oauthGrants.createdAt, last_used: oauthGrants.lastUsedAt }).from(oauthGrants).where(eq(oauthGrants.userId, user.id)),
    one.select({ amount: coupons.amount, expires: coupons.expiresAt, used: coupons.usedAt }).from(coupons).where(eq(coupons.userId, user.id)),
    one.select({ made_in: passkeys.label, added: passkeys.createdAt, last_used: passkeys.lastUsedAt }).from(passkeys).where(eq(passkeys.userId, user.id)),
  ]))
  const names = (ids: string[]) => ids.map(id => getDish(id)?.name ?? id)
  return {
    made_at: now.toISOString(),
    profile: { name: user.name, email: user.email, logs_in_with: user.googleId ? 'Google' : user.passwordHash ? 'password' : 'guest', diet: user.diet, allergens: user.allergens, kitchens: user.kitchen, city: user.city, address: user.address, latitude: user.lat, longitude: user.lng, delivering_to: user.recipient, saved_addresses: user.places, usual_budget: user.budget, invitation_code: user.referralCode, joined: user.createdAt.toISOString() },
    loved: names(user.loved), not_again: names(user.disliked), orders: placed, connected_apps: apps, invitation_coupons: earned, passkeys: keys, passkey_for_every_order: user.passkeyAlways, incognito_orders_not_listed: hidden!.n,
    chats: talks.map(t => ({ title: t.title, last_used: t.last_used.toISOString(), messages: ((t.state as Partial<Memory>).history ?? []).map(({ role, text }) => ({ role, text })), dishes_shown: names((t.state as Partial<Memory>).seen ?? []) })), week_plan: planned.map(p => ({ ...p, dish: getDish(p.dish)?.name ?? p.dish })),
  }
}
