import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { menuOf, restaurantsIn } from '@/domain/catalog'
import { authenticate, createEvalUser, deleteAccount, evalProfile, keepGuest, setPlace, updateProfile, type Session } from '@/server/auth'
import { bringChat, claimTurn, deleteChat, openChat } from '@/server/chats'
import { addToCart, cancelOrder, clearCart, placeOrder, previewOrder, reorder, setLimits, trackOrder } from '@/server/commerce'
import { openPool, type Db } from '@/server/db/client'
import * as schema from '@/server/db/schema'
import { carts, confirmations, conversations, coupons, orderEvents, orderItems, orders, users } from '@/server/db/schema'
import { AppError } from '@/server/errors'
import { askForChange, decideChange } from '@/server/profile'
import { codeOf, settleReferrals } from '@/server/referrals'
import { HOME, visitor } from './browser'
import { openTestDb } from './db'

// Each pool stands for one server instance. Without a real Postgres they are the same single connection.
let db: Db, at: Db[], close: (() => Promise<unknown>)[] = []
beforeAll(async () => {
  const p = openTestDb(), url = process.env.TEST_DATABASE_URL; (globalThis as any).twiggyDb = p; db = await p
  const more = url ? Array.from({ length: 4 }, () => openPool(url)) : []
  at = more.length ? more.map(x => drizzle(x, { schema }) as unknown as Db) : [db, db, db, db]; close = more.map(x => () => x.end())
})
afterAll(() => Promise.all(close.map(c => c())))
const warned = spyOn(console, 'warn').mockImplementation(() => {}); spyOn(console, 'error').mockImplementation(() => {})

const [here, there] = restaurantsIn('Bengaluru').filter(r => r.isOpen && menuOf(r.id).filter(d => d.price < 300).length > 5) as [ReturnType<typeof restaurantsIn>[number], ReturnType<typeof restaurantsIn>[number]]
const cheap = (id: string) => menuOf(id).filter(d => d.price < 300), A = cheap(here.id), B = cheap(there.id), ofA = new Set(A.map(d => d.id))
const on = (i: number) => at[i % at.length]!
const all = <T>(n: number, work: (db: Db, i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => work(on(i), i)))
// 'OK', or the code of a refusal the caller can act on. Anything else is a real failure and stops the test.
const code = async (p: Promise<unknown>) => { try { const r = await p; return (r as { status?: string } | undefined)?.status === 'second_confirmation_required' ? 'TWICE' : 'OK' } catch (e) { if (e instanceof AppError) return e.code; throw e } }
const count = (codes: string[]) => codes.reduce<Record<string, number>>((n, c) => ({ ...n, [c]: (n[c] ?? 0) + 1 }), {})
const person = async (p: object = {}) => { const { token, userId } = await createEvalUser(db, evalProfile.parse({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p })); return { token, userId, now: async (chat?: string) => (await authenticate(db, token, undefined, undefined, chat))! } }
const cartOf = async (s: Session) => (await db.select().from(carts).where(eq(carts.id, s.cart.id)))[0]!
const buy = async (p: { now: (chat?: string) => Promise<Session> }, d = A[0]!, qty = 1, chat?: string) => { await addToCart(db, await p.now(chat), { dishId: d.id, quantity: qty }); const s = await p.now(chat), r = await placeOrder(db, s.user, (await previewOrder(db, s)).confirmationId); if (r.status !== 'placed') throw new Error(r.status); return r.order.order_id }
async function threeChats(p: Awaited<ReturnType<typeof person>>, dishId: string, quantity: number) { const chats: string[] = []; for (let i = 0; i < 3; i++) { const c = await openChat(db, p.userId); await addToCart(db, await p.now(c), { dishId, quantity }); chats.push(c) } expect(new Set(chats).size).toBe(3); return chats }
async function sound(userId: string) {
  const mine = await db.select().from(orders).where(eq(orders.userId, userId)), ids = mine.map(o => o.id), some = ids.length ? ids : ['none']
  const [lines, events, bills, used, all] = await Promise.all([db.select().from(orderItems).where(inArray(orderItems.orderId, some)), db.select().from(orderEvents).where(inArray(orderEvents.orderId, some)), db.select().from(confirmations).where(and(eq(confirmations.userId, userId), isNotNull(confirmations.orderId))), db.select().from(coupons).where(and(eq(coupons.userId, userId), isNotNull(coupons.orderId))), db.select().from(carts).where(eq(carts.userId, userId))])
  expect(bills.map(b => b.orderId).sort()).toEqual([...ids].sort())
  for (const o of mine) {
    const own = lines.filter(l => l.orderId === o.id), bill = bills.find(b => b.orderId === o.id)!.snapshot
    expect(own.reduce((n, l) => n + l.qty * l.unitPrice, 0) - o.discount).toBe(o.total); expect([bill.total, bill.lines.map(l => [l.dishId, l.qty])]).toEqual([o.total, own.sort((a, b) => a.line - b.line).map(l => [l.dishId, l.qty])])
    expect(events.filter(e => e.orderId === o.id && e.status === 'CANCELLED').length).toBeLessThanOrEqual(1)
  }
  expect(new Set(used.map(c => c.orderId)).size).toBe(used.length)
  for (const c of all) { const homes = new Set(c.items.map(i => (ofA.has(i.dishId) ? here.id : there.id))); expect(homes.size).toBeLessThanOrEqual(1); expect(c.restaurantId).toBe([...homes][0] ?? null); expect(new Set(c.items.map(i => i.dishId)).size).toBe(c.items.length) }
  return mine
}

describe('one cart, many hands', () => {
  test('eighty dishes added at once from four servers are all there', async () => {
    const p = await person(), s = await p.now(), got = await all(80, (d, i) => code(addToCart(d, s, { dishId: A[i % 4]!.id, quantity: 1 })))
    expect(count(got)).toEqual({ OK: 80 }); const c = await cartOf(s); expect(c.items.map(i => i.qty)).toEqual([20, 20, 20, 20]); expect(c.version).toBe(s.cart.version + 80); await sound(p.userId)
  }, 30_000)
  test('the limits of a cart hold when everybody adds at once', async () => {
    const p = await person(), s = await p.now(), got = await all(40, d => code(addToCart(d, s, { dishId: A[0]!.id, quantity: 1 }))); expect(count(got)).toEqual({ OK: 20, QUANTITY_LIMIT: 20 }); expect((await cartOf(s)).items).toEqual([{ dishId: A[0]!.id, qty: 20 }])
  }, 30_000)
  test('two kitchens never share a cart', async () => {
    const p = await person(), s = await p.now(); await all(40, (d, i) => code(addToCart(d, s, { dishId: (i % 2 ? A : B)[i % 5]!.id, quantity: 1, replaceCart: i % 3 === 0 }))); await sound(p.userId)
  }, 30_000)
  test('ordering again puts back the whole order or none of it, also while others add', async () => {
    const p = await person(); await addToCart(db, await p.now(), { dishId: A[1]!.id, quantity: 3 }); await addToCart(db, await p.now(), { dishId: A[2]!.id, quantity: 2 }); const id = await buy(p, A[0]!), s = await p.now(), whole = [[A[1]!.id, 3], [A[2]!.id, 2], [A[0]!.id, 1]]
    const got = await all(12, async d => (await reorder(d, s, id)).cart.items.map(i => [i.dish_id, i.quantity])); for (const g of got) expect(g).toEqual(whole)
    expect((await cartOf(s)).items.map(i => [i.dishId, i.qty])).toEqual(whole); await all(30, (d, i) => (i % 3 ? code(addToCart(d, s, { dishId: B[i % 4]!.id, quantity: 1, replaceCart: true })) : code(reorder(d, s, id)))); await sound(p.userId)
  }, 30_000)
  test('starting afresh keeps the limits of the chat in the same step', async () => {
    const p = await person(), s = await p.now(), l = { avoidAllergens: ['peanut'], maxTotal: 500 }; await setLimits(db, s, l); let bare = 0, on = true
    const watch = (async () => { while (on) if (!(await cartOf(s)).avoidAllergens.length) bare++ })(); for (let i = 0; i < 25; i++) await clearCart(at[i % 4]!, s, l); on = false; await watch; expect(bare).toBe(0)
  }, 30_000)
})

describe('money', () => {
  test('one bill pressed on four servers is one order', async () => {
    const p = await person(); await addToCart(db, await p.now(), { dishId: A[0]!.id, quantity: 2 }); const s = await p.now(), { confirmationId: id } = await previewOrder(db, s)
    expect(count(await all(40, d => code(placeOrder(d, s.user, id))))).toEqual({ OK: 1, CONFIRMATION_USED: 39 }); expect(await sound(p.userId)).toHaveLength(1); expect((await cartOf(s)).items).toEqual([])
  }, 30_000)
  test('twenty bills for one cart are still one order', async () => {
    const p = await person(); await addToCart(db, await p.now(), { dishId: A[0]!.id, quantity: 2 }); const s = await p.now(), ids = await all(20, async d => (await previewOrder(d, s)).confirmationId), got = await all(20, (d, i) => code(placeOrder(d, s.user, ids[i]!)))
    expect(count(got)).toEqual({ OK: 1, CART_EMPTY: 19 }); expect(await sound(p.userId)).toHaveLength(1)
  }, 30_000)
  test('an order is always exactly the bill, also when the cart, the rules and the address change under it', async () => {
    const p = await person(); let made = 0
    for (let round = 0; round < 6; round++) {
      const s0 = await p.now(); await clearCart(db, s0); await addToCart(db, await p.now(), { dishId: A[0]!.id, quantity: 1 }); const s = await p.now(), { confirmationId: id } = await previewOrder(db, s)
      const [won] = await Promise.all([code(placeOrder(on(round), s.user, id)), code(addToCart(on(1), s, { dishId: A[1]!.id, quantity: 1 })), code(updateProfile(on(2), p.userId, { name: `N${round}`, diet: 'nonveg', allergens: round % 2 ? A[0]!.allergens.slice(0, 1) : [], kitchen: 'any', budget: null })), code(setPlace(on(3), p.userId, { address: `Flat ${round}, Rose Lane`, city: 'Bengaluru', ...HOME, recipient: null }))])
      expect(['OK', 'CART_CHANGED', 'ALLERGEN']).toContain(won); if (won === 'OK') made++
    }
    expect(await sound(p.userId)).toHaveLength(made)
  }, 60_000)
  test('a reward counts for one order, also when two chats order in the same moment', async () => {
    const p = await person(); for (let i = 0; i < 4; i++) await buy(p); const chats = await threeChats(p, A.find(d => d.price >= 100)!.id, 3)
    const bills = await Promise.all(chats.map(async c => (await previewOrder(db, await p.now(c), new Date(), 'FIFTH75')).confirmationId)), { user } = await p.now(), got = await all(3, (d, i) => code(placeOrder(d, user, bills[i]!)))
    expect(count(got)).toEqual({ OK: 1, OFFER_INVALID: 2 }); expect((await sound(p.userId)).filter(o => o.offerCode === 'FIFTH75')).toHaveLength(1)
  }, 30_000)
  test('a coupon pays once, and comes back once when the order is cancelled', async () => {
    const p = await person(), later = new Date(Date.now() + 9e8); await db.insert(coupons).values({ userId: p.userId, amount: 200, source: `parallel-${p.userId}`, expiresAt: later }); const dish = A.find(d => d.price >= 150)!
    const chats = await threeChats(p, dish.id, 4), name = (await import('@/domain/offers')).REFERRAL.code
    const bills = await Promise.all(chats.map(async c => (await previewOrder(db, await p.now(c), new Date(), name)).confirmationId)), { user } = await p.now(), got = await all(3, (d, i) => code(placeOrder(d, user, bills[i]!)))
    expect(count(got)).toEqual({ OK: 1, OFFER_INVALID: 2 }); const [o] = await sound(p.userId); expect(count(await all(20, d => code(cancelOrder(d, p.userId, o!.id))))).toEqual({ OK: 20 }); await sound(p.userId)
    expect(await db.select({ used: coupons.usedAt, order: coupons.orderId }).from(coupons).where(eq(coupons.userId, p.userId))).toEqual([{ used: null, order: null }]); expect((await trackOrder(db, p.userId, o!.id)).status).toBe('CANCELLED')
  }, 30_000)
})

describe('people', () => {
  test('one turn at a time in one chat', async () => {
    const p = await person(), c = await openChat(db, p.userId); expect(count(await all(20, d => code(claimTurn(d, p.userId, c))))).toEqual({ OK: 1, BUSY: 19 })
  })
  test('logging in twice while still adding dishes moves the chat once and loses no dish', async () => {
    const g = await visitor(), s = (await authenticate(db, g.cookie, undefined, undefined, g.chat))!, m = await person(); await addToCart(db, s, { dishId: A[0]!.id, quantity: 1 })
    const [adds, moves] = await Promise.all([all(20, (d, i) => code(addToCart(d, s, { dishId: A[i % 4]!.id, quantity: 1 }))), all(8, d => bringChat(d, s.user.id, m.userId))])
    expect(count(adds)).toEqual({ OK: 20 }); expect(moves.filter(Boolean)).toHaveLength(1); const c = await cartOf(s); expect([c.userId, c.items.reduce((n, i) => n + i.qty, 0)]).toEqual([m.userId, 21]); expect(await db.select().from(conversations).where(eq(conversations.cartId, c.id))).toHaveLength(1)
  }, 30_000)
  test('signing up twice at once makes one account', async () => {
    const g = await visitor(), id = (await authenticate(db, g.cookie))!.user.id, got = await all(6, (d, i) => code(keepGuest(d, id, { email: `twice-${process.pid}-${i}@test.dev`, password: 'correct horse', name: 'T' }))); expect(got.filter(c => c === 'OK')).toHaveLength(1)
    expect((await db.select().from(users).where(eq(users.id, id)))[0]!.email).toStartWith('twice-')
  }, 30_000)
  test('everything at once for many people: no deadlock, no broken order, nothing of one person at another', async () => {
    const people = await Promise.all(Array.from({ length: 6 }, () => person())); warned.mockClear()
    const past = await Promise.all(people.map(p => buy(p))); await Promise.all(people.map(p => codeOf(db, p.userId)))
    const FINE = ['OK', 'TWICE', 'DIFFERENT_RESTAURANT', 'QUANTITY_LIMIT', 'CART_EMPTY', 'CART_CHANGED', 'NOT_FOUND', 'CHAT_GONE', 'RATE_LIMITED', 'OVER_LIMIT']
    let seed = 7; const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n, seen: string[] = []
    const act = async (d: Db): Promise<unknown> => {
      const i = pick(people.length), p = people[i]!, s = (await authenticate(d, p.token))!
      switch (pick(11)) {
        case 0: case 1: return addToCart(d, s, { dishId: (pick(2) ? A : B)[pick(5)]!.id, quantity: 1 + pick(3), replaceCart: !!pick(2) })
        case 2: case 3: return placeOrder(d, s.user, (await previewOrder(d, s)).confirmationId)
        case 4: return updateProfile(d, p.userId, { name: 'X', diet: 'nonveg', allergens: [], kitchen: 'any', budget: null })
        case 5: return askForChange(d, s, { budget: 500 + pick(400) }).then(w => w && decideChange(d, p.userId, w.id, { allow: ['budget'] })).catch(e => { if (e?.code !== 'CONFLICT') throw e; throw new AppError('NOT_FOUND', 'The profile changed first, which is a correct refusal.') })
        case 6: return cancelOrder(d, p.userId, past[pick(past.length)]!)
        case 7: return reorder(d, s, past[i]!)
        case 8: { const c = await openChat(d, p.userId); return pick(2) ? deleteChat(d, p.userId, c) : c }
        case 9: return settleReferrals(d, p.userId)
        default: return setPlace(d, p.userId, { address: `Flat ${pick(90)}, Rose Lane`, city: 'Bengaluru', ...HOME, recipient: null })
      }
    }
    for (let round = 0; round < 6; round++) seen.push(...(await all(40, d => code(act(d)))))
    const n = count(seen); expect(n.OK).toBeGreaterThan(100); for (const c of Object.keys(n)) expect(FINE).toContain(c); for (const [i, p] of people.entries()) { const mine = await sound(p.userId); expect(mine.map(o => o.id)).toContain(past[i]!) }
    expect(warned.mock.calls.filter(c => String(c[0]).includes('database retry'))).toEqual([])
  }, 90_000)
  test('deleting an account in the middle of everything leaves nothing behind', async () => {
    for (let round = 0; round < 5; round++) {
      const p = await person(), id = await buy(p), s = await p.now(), user = s.user
      await all(24, (d, i) => code(i === 11 ? deleteAccount(d, user) : i % 4 === 0 ? addToCart(d, s, { dishId: A[i % 5]!.id, quantity: 1 }) : i % 4 === 1 ? previewOrder(d, s).then(b => placeOrder(d, user, b.confirmationId)) : i % 4 === 2 ? cancelOrder(d, p.userId, id) : openChat(d, p.userId)).catch(e => { if (e?.cause?.code !== '23503') throw e; return 'GONE' }))
      expect(await Promise.all([users.id, carts.userId, orders.userId, confirmations.userId, conversations.userId].map(async c => (await db.select({ c }).from(c.table).where(eq(c, p.userId))).length))).toEqual([0, 0, 0, 0, 0])
    }
  }, 60_000)
})
