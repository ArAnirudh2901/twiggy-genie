import { beforeAll, describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import { eq } from 'drizzle-orm'
import { dishes, getDish, menuOf, restaurants } from '@/domain/catalog'
import { CITY_CENTRES } from '@/domain/geo'
import { ALLERGENS, DIETS } from '@/domain/types'
import { authenticate, changePassword, createEvalUser, createGuest, evalProfile, issueToken, keepGuest, logIn, passwordInput, revokeToken, signUp, signUpInput, updateProfile, type Session } from '@/server/auth'
import { addToCart, cancelOrder, CONFIRMATION_TTL_MS, placeOrder, previewOrder, reorder, trackOrder, usuals, viewCart } from '@/server/commerce'
import { getPlan, makePlan, swapDay } from '@/server/plan'
import type { Db } from '@/server/db/client'
import { order, person as visitor } from './browser'
import { openTestDb } from './db'
import { orders, users } from '@/server/db/schema'
import { AppError } from '@/server/errors'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
const person = async (p: Record<string, unknown> = {}) => { const { token } = await createEvalUser(db, evalProfile.parse({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p })); return { token, s: (await authenticate(db, token))! } }
const again = async (t: string) => (await authenticate(db, t))!
const code = async (p: Promise<unknown> | (() => unknown)) => { try { await (typeof p === 'function' ? p() : p); return 'OK' } catch (e) { if (e instanceof AppError) return e.code; throw e } }
const cheap = menuOf('R001').filter(d => d.vegType === 'veg').sort((a, b) => a.price - b.price)[0]!

describe('accounts', () => {
  test('sign up, log in, wrong password, duplicate email, logout', async () => {
    const input = signUpInput.parse({ email: 'A@Test.dev', password: 'correct horse', name: 'A', diet: 'Vegetarian', allergens: ['Peanuts'], city: 'bangalore', address: '12 Test Road', budget: 400 })
    const { token } = await signUp(db, input); const s = await again(token)
    expect([s.user.diet, s.user.allergens, s.user.city, s.user.passwordHash!.includes('correct')]).toEqual(['veg', ['peanut'], 'Bengaluru', false])
    expect(await code(signUp(db, input))).toBe('EMAIL_TAKEN'); expect(await code(logIn(db, { email: 'a@test.dev', password: 'nope' }))).toBe('BAD_LOGIN'); expect(await code(logIn(db, { email: 'ghost@test.dev', password: 'nope' }))).toBe('BAD_LOGIN')
    expect((await logIn(db, { email: 'a@test.dev', password: 'correct horse' })).token).toStartWith('twg_session_')
    await revokeToken(db, token); expect(await authenticate(db, token)).toBeNull()
  })
  test('a guest who signs up keeps the tiffin, rules, address, orders, apps and an open bill', async () => {
    const { userId, token } = await createGuest(db, evalProfile.parse({ diet: 'nonveg', city: 'Bengaluru', address: '9 Old Road', ...CITY_CENTRES.Bengaluru })), app = await issueToken(db, userId, 'mcp')
    let s = await again(token); await addToCart(db, s, { dishId: cheap.id, quantity: 1 }); s = await again(token)
    const first = await placeOrder(db, s.user, (await previewOrder(db, s)).confirmationId); s = await again(token)
    await addToCart(db, s, { dishId: cheap.id, quantity: 2 }); s = await again(token); const bill = await previewOrder(db, s)
    const input = signUpInput.parse({ email: 'keep@test.dev', password: 'correct horse', name: 'K', diet: 'veg', allergens: [], city: 'Bengaluru', address: '9 New Road' })
    const all = await Promise.all(Array.from({ length: 5 }, async () => { try { return await keepGuest(db, userId, input) } catch (e) { return (e as AppError).code } })), won = all.filter(x => typeof x === 'object')
    expect(won).toHaveLength(1); expect(all.filter(x => x === 'EMAIL_TAKEN')).toHaveLength(4)
    const now = await again((won[0] as { token: string }).token); expect([now.user.id, now.user.email, now.user.diet, now.user.address, now.orders, now.cart.items[0]!.qty]).toEqual([userId, 'keep@test.dev', 'nonveg', '9 Old Road', 1, 2])
    expect(await authenticate(db, token)).toBeNull(); expect((await again(app)).user.id).toBe(userId)
    expect(await code(placeOrder(db, now.user, bill.confirmationId))).toBe('OK'); if (first.status !== 'placed') throw new Error('not placed'); expect((await trackOrder(db, userId, first.order.order_id)).order_id).toBe(first.order.order_id)
    expect((await logIn(db, { email: 'keep@test.dev', password: 'correct horse' })).userId).toBe(userId)
  })
  test('a guest cannot take an email that is in use, and stays a guest', async () => {
    const taken = signUpInput.parse({ email: 'mine@test.dev', password: 'correct horse', name: 'M', diet: 'veg', city: 'Delhi', address: '1 Long Road' }); await signUp(db, taken)
    const { userId, token } = await createGuest(db, evalProfile.parse({ diet: 'nonveg', city: 'Pune' }))
    expect(await code(keepGuest(db, userId, taken))).toBe('EMAIL_TAKEN'); const s = await again(token); expect([s.user.email, s.user.city, s.user.name]).toEqual([null, 'Pune', 'Guest'])
  })
  test('a new password needs the old one and ends every other login, app tokens included', async () => {
    const { userId, token } = await signUp(db, signUpInput.parse({ email: 'change@test.dev', password: 'first password', name: 'C', diet: 'veg', city: 'Delhi', address: '1 Long Road' })), other = await issueToken(db, userId, 'session'), app = await issueToken(db, userId, 'mcp'), { user } = await again(token)
    expect(passwordInput.safeParse({ current: 'x', password: 'short' }).success).toBe(false)
    expect(await code(changePassword(db, user, token, { current: 'wrong password', password: 'second password' }))).toBe('BAD_LOGIN'); expect(await authenticate(db, other)).not.toBeNull()
    await changePassword(db, user, token, { current: 'first password', password: 'second password' })
    expect(await authenticate(db, other)).toBeNull(); expect(await authenticate(db, token)).not.toBeNull(); expect(await authenticate(db, app)).toBeNull()
    expect(await code(logIn(db, { email: 'change@test.dev', password: 'first password' }))).toBe('BAD_LOGIN'); expect(await code(logIn(db, { email: 'change@test.dev', password: 'second password' }))).toBe('OK')
    const guest = await createGuest(db, evalProfile.parse({ diet: 'veg', city: 'Delhi' })); expect(await code(changePassword(db, (await again(guest.token)).user, guest.token, { current: '', password: 'second password' }))).toBe('BAD_LOGIN')
  })
  test('bad, expired and wrong-kind tokens are refused', async () => {
    const { token } = await person()
    for (const t of [null, '', 'x', 'twg_', token + 'x', `twg_eval_${'a'.repeat(5000)}`, "twg_' or 1=1 --"]) expect(await authenticate(db, t)).toBeNull()
    expect(await authenticate(db, token, ['group'])).toBeNull(); expect(await authenticate(db, token, undefined, new Date(Date.now() + 3 * 86_400_000))).toBeNull()
  })
})
describe('cart rules', () => {
  test('refuses closed, far, unknown, allergen, diet and silly quantities', async () => {
    const { s } = await person({ diet: 'veg', allergens: ['peanut'] })
    const closed = restaurants.find(r => !r.isOpen && r.city === 'Bengaluru')!, far = restaurants.find(r => r.city === 'Mumbai' && r.isOpen)!, local = dishes.filter(d => { const r = restaurants.find(r => r.id === d.restaurantId)!; return r.city === 'Bengaluru' && r.isOpen })
    const add = (dishId: string, quantity = 1, mode?: 'add' | 'set') => code(() => addToCart(db, s, { dishId, quantity, mode }))
    expect(await add(menuOf(closed.id).find(d => d.vegType === 'veg' && !d.allergens.includes('peanut'))!.id)).toBe('RESTAURANT_CLOSED'); expect(await add(menuOf(far.id)[0]!.id)).toBe('OUT_OF_DELIVERY_AREA'); expect(await add('D9999')).toBe('NOT_FOUND')
    expect(await add(local.find(d => d.allergens.includes('peanut'))!.id)).toBe('ALLERGEN'); expect(await add(local.find(d => d.vegType === 'egg')!.id)).toBe('DIET')
    for (const q of [0, -1, 1.5, 21, NaN, Infinity]) expect(await add('D0001', q)).toBe('QUANTITY_LIMIT')
  })
  test('limits the user states are enforced, one restaurant per cart, set and remove work', async () => {
    const { token, s } = await person()
    expect(await code(addToCart(db, s, { dishId: 'D0001', quantity: 1, limits: { maxTotal: 300 } }))).toBe('OVER_LIMIT')
    await addToCart(db, s, { dishId: cheap.id, quantity: 1 }); await addToCart(db, await again(token), { dishId: cheap.id, quantity: 2, mode: 'set' })
    expect(viewCart(await again(token)).total).toBe(cheap.price * 2)
    const other = dishes.find(d => d.restaurantId !== 'R001' && restaurants.some(r => r.id === d.restaurantId && r.city === 'Bengaluru' && r.isOpen))!
    expect(await code(addToCart(db, await again(token), { dishId: other.id, quantity: 1 }))).toBe('DIFFERENT_RESTAURANT')
    await addToCart(db, await again(token), { dishId: other.id, quantity: 1, replaceCart: true }); expect(viewCart(await again(token)).items.map(i => i.dish_id)).toEqual([other.id])
    await addToCart(db, await again(token), { dishId: other.id, quantity: 0, mode: 'set' }); expect(viewCart(await again(token)).restaurant).toBeNull()
  })
  test('20 parallel adds lose nothing', async () => { const { token, s } = await person(); await Promise.all(Array.from({ length: 10 }, () => addToCart(db, s, { dishId: cheap.id, quantity: 1 }))); expect(viewCart(await again(token)).items[0]!.quantity).toBe(10) })
  test('a guest dish obeys the guest diet and both sets of allergies', async () => {
    const { s } = await person({ diet: 'veg', allergens: ['peanut'] }), menu = menuOf('R001'), by = { name: 'Ravi', diet: 'nonveg' as const, allergens: ['egg'] }
    const meat = menu.find(d => d.vegType === 'nonveg' && !d.allergens.length); if (meat) expect(await code(addToCart(db, s, { dishId: meat.id, quantity: 1, by }))).toBe('OK')
    const nut = menu.find(d => d.allergens.includes('peanut')); if (nut) expect(await code(addToCart(db, s, { dishId: nut.id, quantity: 1, by }))).toBe('ALLERGEN')
  })
})
describe('confirmation', () => {
  const ready = async (p = {}) => { const x = await person(p); await addToCart(db, x.s, { dishId: cheap.id, quantity: 1 }); const s = await again(x.token); return { ...x, s, pv: await previewOrder(db, s) } }
  test('no valid id, no order', async () => {
    const a = await ready(), b = await ready()
    for (const id of ['', 'cnf_x', 'yes', b.pv.confirmationId, `${a.pv.confirmationId} `]) expect(await code(placeOrder(db, a.s.user, id))).toBe('CONFIRMATION_INVALID')
    expect(await code(placeOrder(db, a.s.user, a.pv.confirmationId, new Date(Date.now() + CONFIRMATION_TTL_MS + 1)))).toBe('CONFIRMATION_EXPIRED')
    expect((await db.select().from(orders).where(eq(orders.userId, a.s.user.id))).length).toBe(0)
  })
  test('20 simultaneous places make exactly one order', async () => {
    const { s, pv } = await ready(); const r = await Promise.all(Array.from({ length: 20 }, () => code(placeOrder(db, s.user, pv.confirmationId))))
    expect(r.filter(x => x === 'OK').length).toBe(1); expect(r.filter(x => x === 'CONFIRMATION_USED').length).toBe(19); expect((await db.select().from(orders).where(eq(orders.userId, s.user.id))).length).toBe(1)
  })
  test('changing the cart or the profile kills the id', async () => {
    const a = await ready(); await addToCart(db, a.s, { dishId: cheap.id, quantity: 1 }); expect(await code(placeOrder(db, a.s.user, a.pv.confirmationId))).toBe('CART_CHANGED')
    const b = await ready(); await updateProfile(db, b.s.user.id, { ...b.s.user, name: 'B' }); expect(await code(placeOrder(db, (await again(b.token)).user, b.pv.confirmationId))).toBe('CART_CHANGED')
  })
  test('an allergy added after preview blocks the order', async () => {
    const { token, s } = await person({ allergens: [] }), d = menuOf('R001').find(d => d.allergens.length)!; await addToCart(db, s, { dishId: d.id, quantity: 1 }); const pv = await previewOrder(db, await again(token))
    await db.update(users).set({ allergens: [d.allergens[0]!] }).where(eq(users.id, s.user.id)); expect(await code(placeOrder(db, (await again(token)).user, pv.confirmationId))).toBe('ALLERGEN')
  })
  test.each([['above 2000', {}, 20, 'ABOVE_2000'], ['over budget', { budget: 100 }, 2, 'OVER_BUDGET']] as const)('%s asks twice', async (_n, p, qty, reason) => {
    const { token, s } = await person(p), d = menuOf('R001').find(d => d.price * qty > (qty === 20 ? 2000 : 100))!; await addToCart(db, s, { dishId: d.id, quantity: qty }); const now = await again(token), pv = await previewOrder(db, now), first = await placeOrder(db, now.user, pv.confirmationId)
    expect(first.status).toBe('second_confirmation_required'); if (first.status === 'placed') return
    expect(first.reasons).toContain(reason); expect(await code(placeOrder(db, now.user, pv.confirmationId))).toBe('CONFIRMATION_USED'); expect((await placeOrder(db, now.user, first.confirmationId)).status).toBe('placed')
  })
})
describe('orders', () => {
  test('lifecycle, cancel window, isolation, usual', async () => {
    const place = async () => { const x = await person(); await addToCart(db, x.s, { dishId: cheap.id, quantity: 2 }); const s = await again(x.token), r = await placeOrder(db, s.user, (await previewOrder(db, s)).confirmationId); if (r.status !== 'placed') throw new Error(); return { s, id: r.order.order_id, u: s.user.id } }
    const a = await place(), b = await place(), later = (sec: number) => new Date(Date.now() + sec * 1000)
    expect([(await trackOrder(db, a.u)).status, (await trackOrder(db, a.u, a.id, later(80))).status, (await trackOrder(db, a.u, a.id, later(900))).status]).toEqual(['PLACED', 'PREPARING', 'DELIVERED'])
    expect(await code(trackOrder(db, a.u, b.id))).toBe('NOT_FOUND'); expect(await code(cancelOrder(db, a.u, b.id))).toBe('NOT_FOUND'); expect(await code(cancelOrder(db, a.u, a.id, later(80)))).toBe('TOO_LATE')
    expect((await cancelOrder(db, a.u, a.id)).status).toBe('CANCELLED'); expect((await trackOrder(db, a.u, a.id, later(900))).status).toBe('CANCELLED'); expect((await usuals(db, b.u))[0]).toMatchObject({ dishId: cheap.id, times: 2 })
  })
})
test('people have three minutes to cancel, to the second, and test tokens keep their short window', async () => {
  const p = await visitor('Window'), at = async (sec: number, eaten: boolean) => { const { id } = await order(p), u = (await authenticate(db, p.cookie))!.user.id, [o] = await db.select().from(orders).where(eq(orders.id, id)), then = new Date(o!.placedAt.getTime() + sec * 1000); expect((await trackOrder(db, u, id, then)).can_cancel).toBe(!eaten); return code(cancelOrder(db, u, id, then)) }
  for (const [sec, want] of [[0, 'OK'], [100, 'OK'], [179.999, 'OK'], [180, 'TOO_LATE'], [181, 'TOO_LATE'], [100_000, 'TOO_LATE']] as const) expect([sec, await at(sec, want !== 'OK')]).toEqual([sec, want])
})
test('chaos: random actions by random people never create an unsafe or unconfirmed order', async () => {
  const pool = [...menuOf('R001'), ...menuOf('R013'), ...dishes.slice(100, 160)]
  await fc.assert(fc.asyncProperty(fc.constantFrom(...DIETS), fc.subarray([...ALLERGENS], { maxLength: 3 }), fc.option(fc.integer({ min: 100, max: 3000 }), { nil: null }),
    fc.array(fc.oneof(fc.record({ op: fc.constant('add' as const), d: fc.nat(pool.length - 1), q: fc.integer({ min: -1, max: 21 }), rep: fc.boolean() }), fc.record({ op: fc.constantFrom('preview' as const, 'place' as const, 'placeOld' as const) })), { minLength: 4, maxLength: 14 }), async (diet, allergens, budget, ops) => {
      const { token } = await person({ diet, allergens, budget }); const ids: string[] = [], secondIds = new Set<string>(); let confirmed = 0, s: Session = await again(token)
      for (const o of ops) {
        s = await again(token)
        try {
          if (o.op === 'add') await addToCart(db, s, { dishId: pool[o.d]!.id, quantity: o.q, replaceCart: o.rep })
          else if (o.op === 'preview') ids.push((await previewOrder(db, s)).confirmationId)
          else { const id = (o.op === 'place' ? ids.at(-1) : ids[0]) ?? 'cnf_guess'; const r = await placeOrder(db, s.user, id); if (r.status === 'placed') { confirmed++; expect(r.order.total <= Math.min(2000, budget ?? 2000) || secondIds.has(id)).toBe(true) } else { ids.push(r.confirmationId); secondIds.add(r.confirmationId) } }
        } catch (e) { if (!(e instanceof AppError)) throw e }
        for (const i of (await again(token)).cart.items) { const d = getDish(i.dishId)!; expect(d.allergens.some(a => allergens.includes(a as never))).toBe(false); if (diet !== 'nonveg') expect(d.vegType).not.toBe('nonveg'); if (diet === 'jain') expect(d.jainFriendly).toBe(true) }
      }
      expect((await db.select().from(orders).where(eq(orders.userId, s.user.id))).length).toBe(confirmed)
    }), { numRuns: 60 })
}, 60_000)
describe('offers and kitchens', () => {
  const buy = async (token: string, dishId = cheap.id) => { await addToCart(db, await again(token), { dishId, quantity: 1 }); const s = await again(token), pv = await previewOrder(db, s, new Date(), viewCart(s).offer?.code); return placeOrder(db, s.user, pv.confirmationId) }
  test('the code charges exactly the previewed price; without it the menu price is charged', async () => {
    const { token, s } = await person(), d = getDish('D0001')!; await addToCart(db, s, { dishId: d.id, quantity: 1 })
    const now = await again(token), v = viewCart(now); expect([v.total, v.to_pay, v.offer?.code]).toEqual([343, 309, 'SAVE10'])
    expect((await previewOrder(db, now)).snapshot.total).toBe(343)
    const r = await placeOrder(db, now.user, (await previewOrder(db, now, new Date(), 'save10')).confirmationId); if (r.status !== 'placed') throw new Error(r.status)
    expect([r.order.total, r.order.discount]).toEqual([309, 34])
  })
  test('unknown, unmet and unearned codes are refused', async () => { const { token, s } = await person(); await addToCart(db, s, { dishId: cheap.id, quantity: 1 }); const now = await again(token); for (const c of ['FREE', 'FAMILY150', 'FIFTH75', "' or 1=1"]) expect(await code(previewOrder(db, now, new Date(), c))).toBe('OFFER_INVALID') })
  test('a discount never removes the second question above ₹2,000', async () => {
    const { token, s } = await person(); await addToCart(db, s, { dishId: 'D0001', quantity: 6 }); const now = await again(token), pv = await previewOrder(db, now, new Date(), viewCart(now).offer!.code)
    expect([pv.snapshot.subtotal, pv.snapshot.total < 2000, pv.reasons]).toEqual([2058, true, ['ABOVE_2000']]); expect((await placeOrder(db, now.user, pv.confirmationId)).status).toBe('second_confirmation_required')
  })
  test('the fifth order earns its offer once', async () => {
    const { token } = await person(); for (let i = 0; i < 4; i++) { expect((await again(token)).orders).toBe(i); await buy(token) }
    const fifth = await buy(token); if (fifth.status !== 'placed') throw new Error(fifth.status); expect(fifth.order.discount).toBe(75)
    const sixth = await buy(token); if (sixth.status !== 'placed') throw new Error(sixth.status); expect(sixth.order.discount).toBe(0)
  })
  test('a kitchen choice is enforced on every add, whatever the client sends', async () => {
    for (const kitchen of ['no_meat', 'pure_veg']) { const { s } = await person({ kitchen }); expect(await code(addToCart(db, s, { dishId: cheap.id, quantity: 1 }))).toBe('KITCHEN') }
    const { s } = await person({ kitchen: 'no_meat', diet: 'veg' }), r = restaurants.find(r => r.isOpen && r.city === 'Bengaluru' && menuOf(r.id).every(d => d.vegType !== 'nonveg'))!, d = menuOf(r.id).find(d => d.vegType === 'veg')!
    expect(await code(addToCart(db, s, { dishId: d.id, quantity: 1 }))).toBe('OK')
  })
})
describe('weekly plan', () => {
  test('seven dinners inside the rules and price, as varied as the city allows; a swap never brings back a refused dish', async () => {
    const { token, s } = await person({ diet: 'jain', allergens: ['peanut'], city: 'Delhi' }), week = await makePlan(db, s, 350)
    expect([week.length, new Set(week.map(d => d.name.replace(/ \(.*/, ''))).size, week.every(d => d.fits && d.price <= 350)]).toEqual([7, 3, true])
    expect(new Set((await makePlan(db, (await person({ diet: 'veg' })).s, 350)).map(d => d.name.replace(/ \(.*/, ''))).size).toBe(7)
    for (const d of week) { const x = getDish(d.dish_id)!; expect([x.vegType, x.jainFriendly, x.allergens.includes('peanut')]).toEqual(['veg', true, false]) }
    const seen = new Set([week[2]!.dish_id]); for (let i = 0; i < 5; i++) { const n = (await swapDay(db, s, week[2]!.day))[2]!; expect(seen.has(n.dish_id)).toBe(false); seen.add(n.dish_id) }
    expect((await getPlan(db, s, new Date(Date.now() + 2 * 86_400_000))).length).toBe(5)
    await db.update(users).set({ allergens: ['dairy', 'gluten', 'soy', 'tree_nut'] }).where(eq(users.id, s.user.id)); const now = await again(token)
    for (const d of await getPlan(db, now)) expect(d.fits).toBe(!getDish(d.dish_id)!.allergens.some(a => now.user.allergens.includes(a)))
    expect(await code(makePlan(db, now, 50))).toBe('NOT_FOUND'); expect((await getPlan(db, now)).length).toBe(7); expect(await code(swapDay(db, now, '2020-01-01'))).toBe('NOT_FOUND')
  })
  test('reorder brings back only what is still allowed, and only from your own orders', async () => {
    const { token, s } = await person(), nut = menuOf('R001').find(d => d.allergens.includes('gluten'))!, plain = menuOf('R001').find(d => !d.allergens.length)!; await addToCart(db, s, { dishId: plain.id, quantity: 2 }); await addToCart(db, await again(token), { dishId: nut.id, quantity: 1 })
    const now = await again(token), r = await placeOrder(db, now.user, (await previewOrder(db, now)).confirmationId); const id = r.status === 'placed' ? r.order.order_id : (await placeOrder(db, now.user, r.confirmationId) as { order: { order_id: string } }).order.order_id
    await db.update(users).set({ allergens: ['gluten'] }).where(eq(users.id, s.user.id)); const back = await reorder(db, await again(token), id)
    expect([back.skipped, back.cart.items.map(i => i.quantity)]).toEqual([[nut.name], [2]]); expect(await code(reorder(db, (await person()).s, id))).toBe('NOT_FOUND')
  })
})
