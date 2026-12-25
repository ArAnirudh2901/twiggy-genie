import { randomBytes } from 'node:crypto'
import { and, desc, eq, getTableColumns, gt, inArray, isNull, or, sql, type SQL } from 'drizzle-orm'
import { getDish, getRestaurant, kitchenFits, twinsOf } from '@/domain/catalog'
import { etaMinutes, travelMinutes } from '@/domain/geo'
import { canCancel, schedule, STAGES, statusAt, type OrderEvent } from '@/domain/lifecycle'
import { bill, isReward, REFERRAL, smartAdds, withCode, type OfferContext, type AppliedOffer, type Bill, type Line, type SmartAdd } from '@/domain/offers'
import { MAX_QTY, SECOND_CONFIRM_ABOVE, stepUpReasons, stricter, stricterKitchen, unverifiable, violations, type StepUpReason } from '@/domain/policy'
import { riderKmph } from '@/domain/traffic'
import type { Diet, Dish, Eater, FoodRules, Kitchen, Point, Restaurant } from '@/domain/types'
import { rewards, type Cart, type Session, type User } from './auth'
import { atomic, steady, together, type Db } from './db/client'
import { carts, confirmations, coupons, orderEvents, orderItems, orders, users, type CartItem, type OrderSnapshot, type Tightened } from './db/schema'
import { AppError } from './errors'
import { SITE } from '@/site'

export const CONFIRMATION_TTL_MS = 10 * 60_000
const MAX_LINES = 30
export interface CartLimits { maxTotal?: number | null; maxEta?: number | null; avoidAllergens?: string[]; diet?: Diet; kitchen?: Kitchen }
export interface AddInput { dishId: string; quantity: number; mode?: 'add' | 'set'; replaceCart?: boolean; by?: CartItem['by']; limits?: CartLimits }

type Rules = Pick<Cart, 'avoidAllergens' | 'diet' | 'kitchen'>
export type Shopper = Pick<Session, 'user' | 'cart' | 'orders' | 'coupon'>
/** Traffic at this hour. A test user gets one steady pace, so a test has the same answer at any time of day. */
export const paceOf = (user: Pick<User, 'isEval' | 'city'>, now = new Date()) => (user.isEval ? null : riderKmph(user.city, now))
export const rideTo = (user: User, from: Point, kmph = paceOf(user)) => travelMinutes(from, user, kmph)
export const rulesFor = (user: User, cart: Rules, by?: CartItem['by']): FoodRules => ({ diet: by?.diet ?? stricter(user.diet, cart.diet), allergens: [...new Set([...user.allergens, ...cart.avoidAllergens, ...(by?.allergens ?? [])])], kitchen: stricterKitchen(user.kitchen, cart.kitchen) })
/** Everything a search needs to know about a person: their rules, where they are and what they like. */
export const eaterFor = (user: User, cart: Rules): Eater => ({ ...rulesFor(user, cart), city: user.city, location: { lat: user.lat, lng: user.lng }, kmph: paceOf(user), loved: new Set(user.loved.flatMap(twinsOf)), disliked: new Set(user.disliked.flatMap(twinsOf)) })
const linesOf = (items: readonly CartItem[]): Line[] => items.map(i => ({ dish: getDish(i.dishId)!, qty: i.qty }))
type Earned = Pick<Session, 'orders' | 'coupon'>
const offerContext = ({ orders, coupon }: Earned): OfferContext => ({ fifth: orders % 5 === 4, coupon })
/** What an incognito order has to work with. */
const UNEARNED: Earned = { orders: 0, coupon: false }
export const unearned = <T extends Earned>(s: T): T => ({ ...s, ...UNEARNED })
const billOf = (restaurantId: string | null, items: readonly CartItem[], earned: Earned): Bill => (restaurantId && items.length ? bill(restaurantId, linesOf(items), offerContext(earned)) : { subtotal: 0, best: null, to_pay: 0 })

/** The single gate for "may this dish be in this person's order?". Runs on add, on preview and again on place. */
function assertServable(user: User, cart: Rules, dish: Dish, restaurant: Restaurant, by?: CartItem['by']) {
  if (restaurant.city !== user.city) throw new AppError('OUT_OF_DELIVERY_AREA', `${restaurant.name} is in ${restaurant.city} and does not deliver to ${user.city}.`)
  if (!restaurant.isOpen) throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed and cannot take orders.`)
  const rules = rulesFor(user, cart, by), bad = violations(dish, rules)
  if (!bad.length && !kitchenFits(restaurant.id, rules.kitchen)) throw new AppError('KITCHEN', rules.kitchen === 'pure_veg' ? `${restaurant.name} is not a fully vegetarian kitchen.` : `${restaurant.name} also cooks meat.`)
  const worst = bad.find(v => v.code === 'ALLERGEN') ?? bad[0]
  if (worst) throw new AppError(worst.code, bad.map(v => v.message).join(' '), { dish_id: dish.id, ...(worst.allergens ? { allergens: worst.allergens } : {}) })
}
function find(dishId: string) {
  const dish = getDish(dishId), restaurant = dish && getRestaurant(dish.restaurantId)
  if (!dish || !restaurant) throw new AppError('NOT_FOUND', `No dish has the id ${dishId.slice(0, 20)}. Use an id from search_restaurants or get_menu.`)
  return { dish, restaurant }
}
/** The same gate as a plain question, for a dish that was shown before a rule or the city changed. */
export function mayOrder(user: User, cart: Rules, dishId: string): boolean {
  try { const { dish, restaurant } = find(dishId); assertServable(user, cart, dish, restaurant); return true } catch (e) { if (e instanceof AppError) return false; throw e }
}
export interface CartView {
  restaurant: { id: string; name: string } | null; items: { dish_id: string; name: string; quantity: number; unit_price: number; line_total: number; veg_type: string; spice_level: number; allergens: string[]; added_by: string | null }[]
  /** `total` is the menu price. `to_pay` is the price with the best offer, which `offer` names. */
  total: number; offer: AppliedOffer | null; to_pay: number; smart_adds: SmartAdd[]; eta_minutes: number | null; max_total: number | null; warnings: string[]
}
function warningsFor(user: User, cart: Cart, pay: number, subtotal: number): string[] {
  const unknown = unverifiable(rulesFor(user, cart).allergens)
  return [
    ...(user.budget && pay > user.budget ? [`Total ₹${pay} is over this user's usual budget of ₹${user.budget}.`] : []), ...(subtotal > SECOND_CONFIRM_ABOVE ? [`Total ₹${subtotal} is above ₹${SECOND_CONFIRM_ABOVE}, so the user must confirm twice.`] : []),
    ...(unknown.length ? [`Restaurants do not declare ${unknown.join(', ')}. The user should check with the restaurant.`] : []),
  ]
}
/** The short version for a list of chats. */
export function cartLine(cart: Pick<Cart, 'restaurantId' | 'items'>, earned: Earned) {
  return { restaurant: (cart.restaurantId && getRestaurant(cart.restaurantId)?.name) || null, items: cart.items.reduce((n, i) => n + i.qty, 0), to_pay: billOf(cart.restaurantId, cart.items, earned).to_pay }
}
export function viewCart({ user, cart, ...earned }: Shopper): CartView {
  const r = cart.restaurantId ? getRestaurant(cart.restaurantId) : undefined, found = cart.items.map(i => ({ i, d: getDish(i.dishId)! })), b = billOf(cart.restaurantId, cart.items, earned), rules = rulesFor(user, cart), ride = r ? rideTo(user, r) : 0
  return {
    restaurant: r ? { id: r.id, name: r.name } : null,
    items: found.map(({ i, d }) => ({ dish_id: d.id, name: d.name, quantity: i.qty, unit_price: d.price, line_total: d.price * i.qty, veg_type: d.vegType, spice_level: d.spiceLevel, allergens: d.allergens, added_by: i.by?.name ?? null })),
    total: b.subtotal, offer: b.best, to_pay: b.to_pay, smart_adds: r && found.length ? smartAdds(r.id, linesOf(cart.items), offerContext(earned), d => !violations(d, rules).length && (cart.maxEta === null || etaMinutes([d.prepMinutes], ride) <= cart.maxEta), cart.maxTotal ?? user.budget) : [],
    eta_minutes: r && found.length ? etaMinutes(found.map(f => f.d.prepMinutes), ride) : null, max_total: cart.maxTotal, warnings: warningsFor(user, cart, b.to_pay, b.subtotal),
  }
}
async function saveCart(db: Db, cart: Cart, next: Partial<Cart>): Promise<Cart | undefined> {
  const [row] = await db.update(carts).set({ ...next, version: sql`${carts.version} + 1`, updatedAt: sql`now()` }).where(and(eq(carts.id, cart.id), eq(carts.version, cart.version))).returning()
  return row
}
/** Optimistic locking: recompute from the latest row if another request changed the cart first. */
async function editCart(db: Db, s: Pick<Shopper, 'cart'>, change: (cart: Cart) => Partial<Cart>): Promise<Cart> {
  let cart = s.cart
  for (let i = 0; i < 12; i++) {
    const saved = await saveCart(db, cart, change(cart))
    if (saved) return saved
    const [fresh] = await db.select().from(carts).where(eq(carts.id, cart.id))
    if (!fresh) throw new AppError('CHAT_GONE', 'That chat has closed. Start a new one.')
    cart = fresh
  }
  throw new AppError('CONFLICT', 'The cart is being changed from somewhere else. Try again.')
}
export function addToCart(db: Db, s: Shopper, input: AddInput): Promise<Cart> {
  const { dish, restaurant } = find(input.dishId)
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > MAX_QTY || (input.quantity === 0 && input.mode !== 'set')) throw new AppError('QUANTITY_LIMIT', `Quantity must be between 1 and ${MAX_QTY} for each dish.`)
  return editCart(db, s, cart => {
    const limits = { avoidAllergens: [...new Set([...cart.avoidAllergens, ...(input.limits?.avoidAllergens ?? [])])].sort(), maxTotal: input.limits?.maxTotal === undefined ? cart.maxTotal : input.limits.maxTotal, maxEta: input.limits?.maxEta === undefined ? cart.maxEta : input.limits.maxEta, diet: cart.diet, kitchen: cart.kitchen }
    const own = (i: CartItem) => i.dishId === dish.id && (input.by?.id ? i.by?.id === input.by.id : i.by?.name === input.by?.name)
    // The owner of the cart may also change a dish that a friend added. The friend's own food rules still hold for it.
    const target = cart.items.find(own) ?? (!input.by && input.mode === 'set' ? cart.items.find(i => i.dishId === dish.id) : undefined), by = target?.by ?? input.by, same = (i: CartItem) => (target ? i === target : own(i))
    if (input.quantity === 0) { const items = cart.items.filter(i => !same(i)); return { ...limits, items, restaurantId: items.length ? cart.restaurantId : null } }
    assertServable(s.user, limits, dish, restaurant, by)
    let items = cart.items
    if (cart.restaurantId && cart.restaurantId !== restaurant.id && items.length) {
      if (!input.replaceCart) throw new AppError('DIFFERENT_RESTAURANT', `The cart already has food from ${getRestaurant(cart.restaurantId)?.name}. One order is one restaurant. Ask the user, then call again with replace_cart: true.`)
      items = []
    }
    const existing = items.find(same), qty = input.mode === 'set' ? input.quantity : (existing?.qty ?? 0) + input.quantity
    if (qty > MAX_QTY || (!existing && items.length >= MAX_LINES)) throw new AppError('QUANTITY_LIMIT', `At most ${MAX_QTY} of one dish and ${MAX_LINES} different dishes fit in one order.`)
    items = existing ? items.map(i => (same(i) ? { ...i, qty } : i)) : [...items, { dishId: dish.id, qty, ...(by ? { by } : {}) }]
    assertLimits(items, limits, restaurant, s.user, billOf(restaurant.id, items, s).to_pay)
    return { ...limits, items, restaurantId: restaurant.id }
  })
}
function assertLimits(items: readonly CartItem[], limits: { maxTotal: number | null; maxEta: number | null }, restaurant: Restaurant, user: User, total: number, kmph = paceOf(user)) {
  const eta = etaMinutes(items.map(i => getDish(i.dishId)!.prepMinutes), rideTo(user, restaurant, kmph))
  if (limits.maxTotal !== null && total > limits.maxTotal) throw new AppError('OVER_LIMIT', `That makes the total ₹${total}, over the ₹${limits.maxTotal} limit set for this order.`, { total, max_total: limits.maxTotal })
  if (limits.maxEta !== null && eta > limits.maxEta) throw new AppError('OVER_LIMIT', `That would arrive in about ${eta} minutes, later than the ${limits.maxEta} minutes asked for.`, { eta_minutes: eta, max_eta_minutes: limits.maxEta })
}
export const setLimits = (db: Db, s: Pick<Shopper, 'cart' | 'user'>, l: CartLimits) => editCart(db, s, c => ({ maxTotal: l.maxTotal === undefined ? c.maxTotal : l.maxTotal, maxEta: l.maxEta === undefined ? c.maxEta : l.maxEta, avoidAllergens: [...new Set([...c.avoidAllergens, ...(l.avoidAllergens ?? [])])].sort(), diet: l.diet ? stricter(c.diet ?? s.user.diet, l.diet) : c.diet, kitchen: l.kitchen ?? c.kitchen }))
/** Takes back what a waiting change made stricter in its cart. Rules that came from elsewhere stay. */
export async function loosen(db: Db, t: Tightened | null | undefined): Promise<Cart | undefined> {
  const [cart] = t ? await db.select().from(carts).where(eq(carts.id, t.cart)).for('update') : []
  if (t && cart) return editCart(db, { cart }, c => ({ avoidAllergens: c.avoidAllergens.filter(a => !t.allergens.includes(a)), diet: t.diet && c.diet === t.diet[1] ? t.diet[0] : c.diet, kitchen: t.kitchen && c.kitchen === t.kitchen[1] ? t.kitchen[0] : c.kitchen }))
}
export const clearCart = (db: Db, s: Shopper) => editCart(db, s, () => ({ items: [], restaurantId: null, maxTotal: null, maxEta: null, avoidAllergens: [], diet: null, kitchen: null }))

/** `kmph` is the traffic the bill was timed with. An order is checked against the same figure, so a new hour alone never voids a bill. */
function snapshot({ user, cart, ...earned }: Shopper, code: string | null | undefined, kmph: number | null): OrderSnapshot {
  if (!cart.items.length || !cart.restaurantId) throw new AppError('CART_EMPTY', 'The cart is empty. Add a dish first.')
  const restaurant = getRestaurant(cart.restaurantId)!
  for (const i of cart.items) assertServable(user, cart, find(i.dishId).dish, restaurant, i.by)
  if (!user.isEval && !user.pinned) throw new AppError('ADDRESS_NEEDED', `Before ordering, the user must type a delivery address and share a location. They do that at ${SITE}/genie?place.`)
  const priced = linesOf(cart.items), subtotal = billOf(restaurant.id, cart.items, earned).subtotal, offer = code ? withCode(restaurant.id, priced, code, offerContext(earned)) : null, total = subtotal - (offer?.saves ?? 0)
  if (code && !offer) throw new AppError('OFFER_INVALID', 'That offer does not apply to this cart. Preview again without it, or use the offer that view_cart names.')
  assertLimits(cart.items, cart, restaurant, user, total, kmph)
  const lines = cart.items.map(i => { const d = getDish(i.dishId)!; return { dishId: d.id, name: d.name, qty: i.qty, unitPrice: d.price, ...(i.by ? { by: i.by.name } : {}) } })
  return { restaurantId: restaurant.id, restaurantName: restaurant.name, lines, subtotal, offer, total, address: user.recipient ? `${user.recipient}, ${user.address}` : user.address, lat: user.lat, lng: user.lng, prepMinutes: Math.max(...cart.items.map(i => getDish(i.dishId)!.prepMinutes)), travelMinutes: rideTo(user, restaurant, kmph), kmph }
}
export interface Preview { confirmationId: string; expiresAt: Date; snapshot: OrderSnapshot; reasons: StepUpReason[]; warnings: string[] }
const newConfirmation = () => `cnf_${randomBytes(24).toString('base64url')}`

/** With `hidden` the bill is for an incognito order, so it cannot use what the person earned. */
export async function previewOrder(db: Db, shopper: Shopper, now = new Date(), offerCode?: string, hidden = false): Promise<Preview> {
  if (hidden && isReward(offerCode)) throw new AppError('OFFER_INVALID', 'An incognito order cannot use an earned reward. Preview it again without an offer code.')
  const s = hidden ? unearned(shopper) : shopper, { user, cart } = s, snap = snapshot(s, offerCode, paceOf(user, now)), reasons = stepUpReasons(snap.total, user.budget, snap.subtotal), confirmationId = newConfirmation(), expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS)
  await db.insert(confirmations).values({ id: confirmationId, userId: user.id, cartId: cart.id, cartVersion: cart.version, snapshot: snap, reasons, private: hidden, expiresAt })
  return { confirmationId, expiresAt, snapshot: snap, reasons, warnings: warningsFor(user, cart, snap.total, snap.subtotal) }
}
export type PlaceResult = { status: 'placed'; order: OrderView } | { status: 'second_confirmation_required'; confirmationId: string; expiresAt: Date; total: number; reasons: StepUpReason[] }

/** Says why a bill cannot be placed. */
export function whyNot(c?: Pick<typeof confirmations.$inferSelect, 'usedAt' | 'orderId'>): AppError {
  if (!c) return new AppError('CONFIRMATION_INVALID', 'That confirmation id is not valid. Call preview_order, show the user the result, and use the id it returns.')
  if (c.usedAt) return new AppError('CONFIRMATION_USED', c.orderId ? `That confirmation was already used for order ${c.orderId}. No second order was placed.` : 'That confirmation was already used. Use the newest id or preview again.', c.orderId ? { order_id: c.orderId } : {})
  return new AppError('CONFIRMATION_EXPIRED', 'That confirmation has expired. Preview the order again.')
}
/**
 * The only code that creates an order. The id must be this user's, unexpired, unused, and match its own cart exactly as previewed.
 * Requests come through `placeFor`, which stops an app that has no approval. `pressed` means that the person already said both yeses on our page, and whether they want the order incognito.
 */
export async function placeOrder(db: Db, user: User, confirmationId: string, now = new Date(), pressed?: { incognito: boolean }): Promise<PlaceResult> {
  // Safe to repeat: the confirmation id works once, so an order that did get through is found, not placed again.
  return steady(() => atomic(db, async (tx, last) => {
    const mine = and(eq(confirmations.id, confirmationId), eq(confirmations.userId, user.id))
    // Sent together, but the database runs them in this order, and each one sees what the one before it waited for.
    const [, [cart], [c], [n]] = await Promise.all([
      // One order at a time per person. Two carts placed together must not both count as the fifth order.
      tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('no key update'),
      tx.select().from(carts).where(inArray(carts.id, tx.select({ id: confirmations.cartId }).from(confirmations).where(mine))).for('update'),
      tx.update(confirmations).set({ usedAt: now }).where(and(mine, isNull(confirmations.usedAt), gt(confirmations.expiresAt, now))).returning(),
      tx.select(rewards(sql`users.id`, now)).from(users).where(eq(users.id, user.id)),
    ])
    if (!c) {
      const [old] = await tx.select().from(confirmations).where(mine)
      throw whyNot(old)
    }
    const hidden = cart!.incognito || (pressed?.incognito ?? c.private), fresh = snapshot({ user, cart: cart!, ...(cart!.incognito || c.private ? UNEARNED : n!) }, c.snapshot.offer?.code, c.snapshot.kmph ?? null)
    if (hidden && isReward(fresh.offer?.code)) throw new AppError('OFFER_INVALID', 'An incognito order cannot use an earned reward. Preview it again as an incognito order.')
    if (c.cartVersion !== cart!.version || JSON.stringify(fresh) !== JSON.stringify(canonical(c.snapshot))) throw new AppError('CART_CHANGED', 'The cart or profile changed after this bill was made. Preview the order again for a new bill.')
    if (c.reasons.length && c.step === 1 && !pressed) {
      const id = newConfirmation(), expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS)
      await last(tx.insert(confirmations).values({ id, userId: user.id, cartId: c.cartId, cartVersion: c.cartVersion, snapshot: c.snapshot, reasons: c.reasons, step: 2, private: c.private, expiresAt }))
      return { status: 'second_confirmation_required', confirmationId: id, expiresAt, total: fresh.total, reasons: c.reasons }
    }
    const id = `TW${[...randomBytes(8)].map(b => 'ABCDEFGHJKMNPQRSTVWXYZ23456789'[b % 30]).join('')}`, events = schedule(now, fresh.prepMinutes, fresh.travelMinutes, user.isEval || process.env.FAST_DELIVERY === '1')
    // One coupon per order. The lock on this person keeps two orders from taking the same one.
    const [coupon] = fresh.offer?.code === REFERRAL.code ? await tx.update(coupons).set({ usedAt: now }).where(inArray(coupons.id, tx.select({ id: coupons.id }).from(coupons).where(and(eq(coupons.userId, user.id), isNull(coupons.usedAt), gt(coupons.expiresAt, now))).orderBy(coupons.expiresAt).limit(1))).returning({ id: coupons.id }) : []
    await last(
      tx.insert(orders).values({ id, userId: user.id, restaurantId: fresh.restaurantId, restaurantName: fresh.restaurantName, total: fresh.total, discount: fresh.offer?.saves ?? 0, offerCode: fresh.offer?.code ?? null, address: fresh.address, etaMinutes: fresh.prepMinutes + fresh.travelMinutes, placedAt: now, private: hidden, cartId: hidden && !cart!.incognito ? null : cart!.id }),
      tx.insert(orderItems).values(fresh.lines.map((l, line) => ({ orderId: id, line, dishId: l.dishId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, addedBy: l.by ?? null }))),
      tx.insert(orderEvents).values(events.map(e => ({ orderId: id, ...e }))),
      tx.update(confirmations).set({ orderId: id }).where(eq(confirmations.id, c.id)),
      ...(coupon ? [tx.update(coupons).set({ orderId: id }).where(eq(coupons.id, coupon.id))] : []),
      tx.update(carts).set({ items: [], restaurantId: null, maxTotal: null, maxEta: null, avoidAllergens: [], diet: null, kitchen: null, version: sql`${carts.version} + 1`, updatedAt: now }).where(eq(carts.id, cart!.id)),
    )
    return { status: 'placed', order: orderView({ id, restaurantId: fresh.restaurantId, restaurantName: fresh.restaurantName, total: fresh.total, discount: fresh.offer?.saves ?? 0, offerCode: fresh.offer?.code ?? null, address: fresh.address, etaMinutes: fresh.prepMinutes + fresh.travelMinutes, placedAt: now, private: hidden }, fresh.lines.map(l => ({ name: l.name, qty: l.qty })), events, now) }
  }))
}
/** jsonb does not keep key order, so rebuild the stored snapshot in the order the code writes it. */
const canonical = (s: OrderSnapshot): OrderSnapshot => ({
  restaurantId: s.restaurantId, restaurantName: s.restaurantName, lines: s.lines.map(l => ({ dishId: l.dishId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, ...(l.by ? { by: l.by } : {}) })),
  subtotal: s.subtotal, offer: s.offer ? { code: s.offer.code, title: s.offer.title, saves: s.offer.saves } : null, total: s.total, address: s.address, lat: s.lat, lng: s.lng, prepMinutes: s.prepMinutes, travelMinutes: s.travelMinutes, kmph: s.kmph ?? null,
})
export interface OrderView { order_id: string; status: string; restaurant: { id: string; name: string }; items: { name: string; quantity: number }[]; total: number; discount: number; address: string; eta_minutes: number; placed_at: string; can_cancel: boolean; timeline: { status: string; at: string; done: boolean }[]; /** Only there when the order is incognito. */ incognito?: true }
function orderView(o: Omit<typeof orders.$inferSelect, 'userId' | 'cartId'>, items: { name: string; qty: number }[], events: OrderEvent[], now: Date): OrderView {
  const status = statusAt(events, now), rank = (s: string) => (s === 'CANCELLED' ? 9 : STAGES.indexOf(s as never))
  return {
    order_id: o.id, status, restaurant: { id: o.restaurantId, name: o.restaurantName }, items: items.map(i => ({ name: i.name, quantity: i.qty })), total: o.total, discount: o.discount, address: o.address, eta_minutes: o.etaMinutes, placed_at: o.placedAt.toISOString(), can_cancel: canCancel(status),
    timeline: [...events].sort((a, b) => a.at.getTime() - b.at.getTime() || rank(a.status) - rank(b.status)).map(e => ({ status: e.status, at: e.at.toISOString(), done: e.at <= now })),
    ...(o.private ? { incognito: true } : {}),
  }
}
export const itemsOf = sql<{ name: string; qty: number }[]>`(select coalesce(json_agg(json_build_object('name', i.name, 'qty', i.qty) order by i.line), '[]') from order_items i where i.order_id = orders.id)`
const eventsOf = sql<{ status: OrderEvent['status']; at: number }[]>`(select coalesce(json_agg(json_build_object('status', e.status, 'at', (extract(epoch from e.at) * 1000)::float8)), '[]') from order_events e where e.order_id = orders.id)`
const orderRow = { ...getTableColumns(orders), items: itemsOf, events: eventsOf }
const datesOf = (events: { status: OrderEvent['status']; at: number }[]): OrderEvent[] => events.map(e => ({ status: e.status, at: new Date(e.at) }))
/** Orders with their dishes and stages in one query, so all three always belong together. */
export async function readOrders(db: Db, userId: string, which: SQL | undefined, limit: number, now: Date): Promise<OrderView[]> {
  const rows = await db.select(orderRow).from(orders).where(and(eq(orders.userId, userId), which)).orderBy(desc(orders.placedAt)).limit(limit)
  return rows.map(({ items, events, ...o }) => orderView(o, items, datesOf(events), now))
}
export const isLive = (o: OrderView) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
export const ordersById = (db: Db, userId: string, ids: string[], now = new Date()) => readOrders(db, userId, inArray(orders.id, ids), ids.length, now)
/** An incognito order is listed only for the chat that placed it. */
export const recentOrders = (db: Db, { user, cart }: Pick<Shopper, 'user' | 'cart'>, limit: number, now = new Date()) => readOrders(db, user.id, or(eq(orders.private, false), eq(orders.cartId, cart.id)), limit, now)
/** The newest order placed from this chat's cart. */
export const ownOrder = (db: Db, { user, cart }: Pick<Shopper, 'user' | 'cart'>, now = new Date()) => readOrders(db, user.id, eq(orders.cartId, cart.id), 1, now)
/** With several orders about, "my order" means the one on its way from this chat, then any on its way, then the newest. */
export async function currentOrder(db: Db, s: Pick<Shopper, 'user' | 'cart'>, now = new Date()): Promise<OrderView> {
  const [[mine], all] = await together(db, one => Promise.all([ownOrder(one, s, now), recentOrders(one, s, 10, now)])), o = mine && isLive(mine) ? mine : (all.find(isLive) ?? all[0])
  if (!o) throw new AppError('NOT_FOUND', 'There are no orders yet.')
  return o
}
/** An exact id finds any order of this person, so an incognito order can still be looked up by whoever kept its id. */
export async function trackOrder(db: Db, userId: string, orderId?: string, now = new Date()) {
  const [o] = await readOrders(db, userId, orderId ? eq(orders.id, orderId) : eq(orders.private, false), 1, now)
  if (!o) throw new AppError('NOT_FOUND', orderId ? 'No order of yours has that id.' : 'There are no orders yet.')
  return o
}
export const tooLate = (status: string) => new AppError('TOO_LATE', status === 'DELIVERED' ? 'That order was already delivered.' : 'The kitchen has started cooking, so the order can no longer be cancelled.', { status })
/** Requests come through `cancelFor`, for the same reason as orders. */
export async function cancelOrder(db: Db, userId: string, orderId: string, now = new Date()) {
  return steady(() => atomic(db, async (tx, last) => {
    // The stages are read by a query of their own, after the lock, so a cancellation that got in first is seen.
    const mine = and(eq(orders.userId, userId), eq(orders.id, orderId)), [[locked], [o]] = await Promise.all([tx.select({ id: orders.id }).from(orders).where(mine).for('update'), tx.select(orderRow).from(orders).where(mine)])
    if (!locked || !o) throw new AppError('NOT_FOUND', 'No order of yours has that id.')
    const { items, events, ...row } = o, stages = datesOf(events), status = statusAt(stages, now)
    if (status === 'CANCELLED') return orderView(row, items, stages, now)
    if (!canCancel(status)) throw tooLate(status)
    await last(tx.delete(orderEvents).where(and(eq(orderEvents.orderId, orderId), gt(orderEvents.at, now))), tx.insert(orderEvents).values({ orderId, status: 'CANCELLED', at: now }),
      // A coupon spent on a cancelled order can be used again.
      tx.update(coupons).set({ usedAt: null, orderId: null }).where(eq(coupons.orderId, orderId)))
    return orderView(row, items, [...stages.filter(e => e.at <= now), { status: 'CANCELLED', at: now }], now)
  }))
}
export async function reorder(db: Db, s: Shopper, orderId: string): Promise<{ cart: CartView; skipped: string[] }> {
  const lines = await db.select({ dishId: orderItems.dishId, name: orderItems.name, qty: orderItems.qty }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(and(eq(orders.id, orderId), eq(orders.userId, s.user.id), isNull(orderItems.addedBy))).orderBy(orderItems.line)
  if (!lines.length) throw new AppError('NOT_FOUND', 'No order of yours has that id.')
  const plain = { avoidAllergens: [], diet: null, kitchen: null }, skipped: string[] = []
  const fine = lines.filter(l => { try { const { dish, restaurant } = find(l.dishId); assertServable(s.user, plain, dish, restaurant); return true } catch (e) { if (!(e instanceof AppError)) throw e; skipped.push(l.name); return false } })
  if (!fine.length) throw new AppError('CART_EMPTY', 'Nothing from that order can be ordered now. The kitchen is closed or the dishes break your food rules.')
  let cart = await clearCart(db, s)
  for (const l of fine) cart = await addToCart(db, { ...s, cart }, { dishId: l.dishId, quantity: l.qty })
  return { cart: viewCart({ ...s, cart }), skipped }
}
export async function savedSoFar(db: Db, userId: string): Promise<number> {
  const [r] = await db.select({ saved: sql<number>`coalesce(sum(${orders.discount}), 0)::int` }).from(orders).where(and(eq(orders.userId, userId), eq(orders.private, false), sql`not exists (select 1 from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${orderEvents.status} = 'CANCELLED')`))
  return r!.saved
}
/** Preference memory: what this user orders most, optionally at one restaurant. */
export async function usuals(db: Db, userId: string, restaurantId?: string) {
  const n = sql<number>`sum(${orderItems.qty})::int`
  return db.select({ dishId: orderItems.dishId, name: orderItems.name, restaurantId: orders.restaurantId, restaurantName: orders.restaurantName, times: n }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orders.userId, userId), eq(orders.private, false), isNull(orderItems.addedBy), restaurantId ? eq(orders.restaurantId, restaurantId) : undefined)).groupBy(orderItems.dishId, orderItems.name, orders.restaurantId, orders.restaurantName).orderBy(desc(n)).limit(3)
}
