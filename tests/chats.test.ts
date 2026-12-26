import { beforeAll, describe, expect, test } from 'bun:test'
import { eq, sql } from 'drizzle-orm'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { getDish, menuOf, restaurantsIn } from '@/domain/catalog'
import type { GenieEvent } from '@/domain/events'
import type { Dish } from '@/domain/types'
import { callTool } from '@/server/agent/tools'
import { runTurn, type TurnInput } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile, INCOGNITO_MS, issueToken, revokeKind, updateProfile } from '@/server/auth'
import { deleteChat, listChats, openChat, recentChat, sweepIncognito } from '@/server/chats'
import { addToCart, currentOrder, placeOrder, previewOrder, recentOrders, savedSoFar, trackOrder, usuals, viewCart } from '@/server/commerce'
import type { Db } from '@/server/db/client'
import { openTestDb } from './db'
import { screen } from '@/server/screen'
import { problem } from '@/server/pipeline'
import { z } from 'zod'
import { carts, confirmations, conversations, orders, traces } from '@/server/db/schema'
import { AppError } from '@/server/errors'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
const code = async (p: Promise<unknown>) => { try { await p; return 'OK' } catch (e) { if (e instanceof AppError) return e.code; throw e } }
const later = (ms: number) => new Date(Date.now() + ms)
const [one, two, three] = restaurantsIn('Bengaluru').filter(r => r.isOpen).map(r => menuOf(r.id).filter(d => d.vegType === 'veg').sort((a, b) => a.price - b.price)[0]!) as [any, any, any]

async function person() {
  const { token, userId } = await createEvalUser(db, evalProfile.parse({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }))
  const at = async (chat?: string) => (await authenticate(db, token, undefined, undefined, chat))!
  const add = async (chat: string | undefined, dishId: string, quantity = 1) => addToCart(db, await at(chat), { dishId, quantity })
  const preview = async (chat?: string, offer = false) => { const s = await at(chat); return previewOrder(db, s, new Date(), offer ? viewCart(s).offer?.code : undefined) }
  const place = async (id: string) => { const s = await at(); let r = await placeOrder(db, s.user, id); if (r.status !== 'placed') r = await placeOrder(db, s.user, r.confirmationId); if (r.status !== 'placed') throw new Error(r.status); return r.order }
  const buy = async (chat: string | undefined, dishId: string, quantity = 1) => { await add(chat, dishId, quantity); return place((await preview(chat)).confirmationId) }
  const talk = async (chat: string, input: string | TurnInput) => { const ev: GenieEvent[] = []; for await (const e of runTurn({ db, token, session: await at(chat), conversationId: chat }, typeof input === 'string' ? { text: input } : input)) ev.push(e); return ev }
  return { token, userId, at, add, preview, place, buy, talk, open: (incognito = false) => openChat(db, userId, incognito) }
}

describe('several chats, several orders', () => {
  test('each chat has its own cart, and placing one order leaves the other alone', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(); expect(b).not.toBe(a); await p.add(b, two.id, 2)
    const pa = await p.preview(a), pb = await p.preview(b); expect([pa.snapshot.restaurantId, pb.snapshot.restaurantId]).toEqual([one.restaurantId, two.restaurantId])
    const first = await p.place(pa.confirmationId); expect((await p.at(a)).cart.items).toEqual([]); expect((await p.at(b)).cart.items).toEqual([{ dishId: two.id, qty: 2 }])
    const second = await p.place(pb.confirmationId); expect([first.restaurant.id, second.restaurant.id]).toEqual([one.restaurantId, two.restaurantId])
    expect([(await currentOrder(db, await p.at(a))).order_id, (await currentOrder(db, await p.at(b))).order_id]).toEqual([first.order_id, second.order_id])
    expect(new Map((await listChats(db, await p.at())).map(c => [c.id, c.order_id]))).toEqual(new Map([[a, first.order_id], [b, second.order_id]]))
  })
  test('an unused chat is reused, even when five tabs ask at once, and the first one takes the main cart', async () => {
    const p = await person(), ids = await Promise.all(Array.from({ length: 5 }, () => p.open())); expect(new Set(ids).size).toBe(1); expect((await p.at(ids[0])).cart.id).toBe((await p.at()).cart.id)
    await p.add(ids[0], one.id); const next = await p.open(); expect(next).not.toBe(ids[0]!); expect((await p.at(next)).cart).toMatchObject({ main: false, items: [] })
  })
  test('a chat opened again still shows the dishes it asked about, until the question is answered', async () => {
    const p = await person(), chat = await p.open(), asked: GenieEvent[] = [], options = async () => (await screen(db, await p.at(chat), chat)).chat.options
    expect(await options()).toEqual([])
    for await (const e of runTurn({ db, token: p.token, session: await p.at(chat), conversationId: chat, models: [] }, { text: 'paneer under 250' })) asked.push(e)
    const dishes = asked.flatMap(e => (e.type === 'options' ? e.dishes : [])); expect(dishes.length).toBeGreaterThan(0); expect(await options()).toEqual(dishes)
    await p.talk(chat, { action: 'add', dishId: dishes[0]!.dish_id }); expect(await options()).toEqual([])
  })
  test('an error is never cached, or a closed chat would block the app for good', () => {
    for (const e of [new AppError('CHAT_GONE', 'gone'), new z.ZodError([])]) expect(problem(e).headers.get('cache-control')).toBe('no-store')
    expect(problem(new AppError('CHAT_GONE', 'gone')).status).toBe(410)
  })
  test('a chat started from the menu page is named after its dish, also once Genie is asked for the bill', async () => {
    const p = await person(), a = await p.open(), title = async () => (await listChats(db, await p.at())).find(c => c.id === a)!.title
    expect(await title()).toBeNull(); await p.add(a, two.id); expect(await title()).toBe(two.baseName); await p.talk(a, 'show my cart'); expect(await title()).toBe(two.baseName)
  })
  test('a chat still on its first answer counts as used', async () => {
    const p = await person(), a = await p.open(), turn = runTurn({ db, token: p.token, session: await p.at(a), conversationId: a }, { text: 'show my cart' }); await turn.next(); expect(await p.open()).not.toBe(a); for await (const _ of turn) {}
    const q = await person(), b = await q.open(); expect(await openChat(db, q.userId, false, [b])).not.toBe(b)
  })
  test("nobody can reach another person's chat or its cart", async () => {
    const p = await person(), q = await person(), a = await p.open(); await p.add(a, one.id); const pv = await p.preview(a)
    expect(await code(authenticate(db, q.token, undefined, undefined, a))).toBe('CHAT_GONE'); expect(await code(deleteChat(db, q.userId, a))).toBe('CHAT_GONE'); expect(await code(placeOrder(db, (await q.at()).user, pv.confirmationId))).toBe('CONFIRMATION_INVALID')
    expect((await p.at(a)).cart.items.length).toBe(1)
  })
  test('outside clients keep the main cart whatever chats are open', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(); await p.add(b, two.id)
    expect((await callTool(p.token, 'view_cart')).data.items[0].dish_id).toBe(one.id); expect((await callTool(p.token, 'view_cart', {}, b)).data.items[0].dish_id).toBe(two.id)
  })
  test('of four carts placed at the same moment, only one is the fifth order', async () => {
    const p = await person(); for (let i = 0; i < 4; i++) await p.buy(undefined, one.id)
    const bills: string[] = []; for (let i = 0; i < 4; i++) { const c = await p.open(); await p.add(c, one.id, 20); const b = await previewOrder(db, await p.at(c), new Date(), 'FIFTH75'); expect(b.snapshot.offer?.code).toBe('FIFTH75'); bills.push(b.confirmationId) }
    const user = (await p.at()).user, last: string[] = []; for (const id of bills) { const r = await placeOrder(db, user, id); if (r.status === 'placed') throw new Error('a large order should ask twice'); last.push(r.confirmationId) }
    await Promise.all(last.map(() => db.execute(sql`select pg_sleep(0.05)`)))
    expect((await Promise.all(last.map(id => code(placeOrder(db, user, id))))).sort()).toEqual(['OFFER_INVALID', 'OFFER_INVALID', 'OFFER_INVALID', 'OK'])
  })
  test('a profile change cancels open previews in every chat', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(); await p.add(b, two.id); const ids = [await p.preview(a), await p.preview(b)].map(x => x.confirmationId)
    await updateProfile(db, p.userId, { ...(await p.at()).user, name: 'P' }); const { user } = await p.at(); for (const id of ids) expect(await code(placeOrder(db, user, id))).toBe('CART_CHANGED')
  })
  test('deleting a chat removes its cart and bills but keeps the order. The main cart is only emptied', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(), o = await p.buy(b, two.id); await p.add(b, two.id); const open = await p.preview(b), cart = (await p.at(b)).cart.id
    await deleteChat(db, p.userId, b); expect(await code(p.at(b))).toBe('CHAT_GONE'); expect(await db.select().from(confirmations).where(eq(confirmations.cartId, cart))).toEqual([]); expect(await code(placeOrder(db, (await p.at()).user, open.confirmationId))).toBe('CONFIRMATION_INVALID')
    expect((await trackOrder(db, p.userId, o.order_id)).restaurant.id).toBe(two.restaurantId); await deleteChat(db, p.userId, a); expect((await p.at()).cart).toMatchObject({ main: true, items: [] }); expect((await p.at(await p.open())).cart.main).toBe(true)
  })
  test('a cart whose chat was just deleted says so instead of crashing', async () => { const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(); await p.add(b, two.id); const s = await p.at(b); await deleteChat(db, p.userId, b); expect(await code(addToCart(db, s, { dishId: two.id, quantity: 1 }))).toBe('CHAT_GONE') })
  test('every chat has its own group link', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(); await p.add(b, two.id); const [ca, cb] = [(await p.at(a)).cart.id, (await p.at(b)).cart.id]
    const la = await issueToken(db, p.userId, 'group', undefined, ca), lb = await issueToken(db, p.userId, 'group', undefined, cb), host = async (t: string) => (await authenticate(db, t, ['group']))?.cart.id
    expect([await host(la), await host(lb)]).toEqual([ca, cb]); await revokeKind(db, p.userId, 'group', cb); expect(await host(la)).toBe(ca); expect(await host(lb)).toBeUndefined()
  })
  test('comes back to the last chat, or to one with food waiting, and otherwise starts clean', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); await Bun.sleep(5); const b = await p.open(); expect((await recentChat(db, p.userId))?.id).toBe(b); expect((await recentChat(db, p.userId, later(7 * 3_600_000)))?.id).toBe(a)
    await deleteChat(db, p.userId, a); expect((await recentChat(db, p.userId, later(7 * 3_600_000)))?.id).toBeUndefined()
  })
  test('my order means the one on its way', async () => {
    const p = await person(), a = await p.open(), old = await p.buy(a, one.id); await db.update(orders).set({ placedAt: later(-60_000) }).where(eq(orders.id, old.order_id)); const b = await p.open(), live = await p.buy(b, two.id)
    await callTool(p.token, 'cancel_order', { order_id: old.order_id }); expect((await currentOrder(db, await p.at(a))).order_id).toBe(live.order_id)
  })
  test('Genie works on the cart of the chat it is in, and names the chat after the first request', async () => {
    const p = await person(), a = await p.open(); await p.add(a, one.id); const b = await p.open(), ev = await p.talk(b, { action: 'add', dishId: two.id }); expect((ev.find(e => e.type === 'preview') as any).preview.cart.restaurant.id).toBe(two.restaurantId)
    expect((await p.at(a)).cart.items).toEqual([{ dishId: one.id, qty: 1 }]); await p.talk(b, 'show my cart'); expect((await listChats(db, await p.at())).find(c => c.id === b)).toMatchObject({ title: two.baseName, items: 1 })
    const done = await p.talk(b, 'yes'); expect(done.some(e => e.type === 'order')).toBe(true); expect((await p.at(a)).cart.items.length).toBe(1)
  })
  describe('a dish from a second kitchen', () => {
    const chunk = (c: any[]) => ({ stream: simulateReadableStream({ chunks: [{ type: 'stream-start', warnings: [] }, ...c, { type: 'finish', finishReason: { unified: c[0].type === 'tool-call' ? 'tool-calls' : 'stop', raw: 'x' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } }] as any }) })
    const call = (toolName: string, input: object) => chunk([{ type: 'tool-call', toolCallId: `${toolName}${Math.random()}`, toolName, input: JSON.stringify(input) }])
    let plain = false
    const ask = async (have: Dish, want: Dish, ...more: unknown[]) => {
      const p = await person(), a = await p.open(); await p.add(a, have.id); let i = 0; const steps = [call('get_menu', { restaurant_id: want.restaurantId }), call('add_to_cart', { dish_id: want.id, quantity: 2 }), ...more], ev: GenieEvent[] = []
      const model = { id: `mock-separate-${have.id}-${want.id}`, model: new MockLanguageModelV4({ doStream: async () => steps[Math.min(i++, steps.length - 1)]! as any }) } as any
      for await (const e of runTurn({ db, token: p.token, session: await p.at(a), conversationId: a, models: [model] }, { text: `also get me two ${want.baseName}${plain ? '' : ' for my friend'}` })) ev.push(e)
      return { p, a, ev, calls: () => i, cart: async () => (await p.at(a)).cart.items, separate: (ev.find(e => e.type === 'separate') as any)?.dish.dish_id }
    }
    const open = restaurantsIn('Bengaluru').filter(r => r.isOpen).map(r => menuOf(r.id).filter(d => d.vegType === 'veg' && !d.allergens.length)), makes = (menu: Dish[], base: string) => menu.some(d => d.baseName === base)
    const [have, want] = open.flatMap((x, i) => open.slice(i + 1).flatMap(y => { const w = y.find(d => !makes(menuOf(x[0]?.restaurantId ?? ''), d.baseName)); return x[0] && w ? [[x[0], w] as const] : [] }))[0]!
    test('is offered as an order of its own, in a sentence written by code', async () => {
      const t = await ask(have, want); expect(t.separate).toBe(want.id); expect(t.calls()).toBe(2); expect(await t.cart()).toEqual([{ dishId: have.id, qty: 1 }])
      expect(t.ev.map(e => (e.type === 'text' ? e.delta : '')).join('')).toContain('One order comes from one kitchen.'); expect(t.ev.some(e => e.type === 'tool' && /replace_cart|Ask the user/.test(e.note ?? ''))).toBe(false)
    })
    test('is handled the same by code alone when the message is only an order', async () => {
      plain = true
      try {
        const t = await ask(have, want); expect(t.calls()).toBe(0); expect(getDish(t.separate)!.baseName).toBe(want.baseName); expect(await t.cart()).toEqual([{ dishId: have.id, qty: 1 }])
        let tried = 0
        for (const k of restaurantsIn('Bengaluru').filter(r => r.isOpen)) {
          const menu = menuOf(k.id).filter(d => d.vegType === 'veg'), base = menu[0]!, others = [...new Map(menu.filter(d => d.baseName !== base.baseName).map(d => [d.baseName, d])).values()]
          for (const extra of others) { tried++; const u = await ask(base, extra); expect([extra.name, u.separate, u.calls(), (await u.cart()).map(l => getDish(l.dishId)!.restaurantId)]).toEqual([extra.name, undefined, 0, [k.id, k.id]]) }
        }
        expect(tried).toBeGreaterThan(50)
      } finally { plain = false }
    })
    test('replaces the tiffin only after a yes, and a no keeps it', async () => {
      const no = await ask(have, want); await no.p.talk(no.a, 'no'); expect(await no.cart()).toEqual([{ dishId: have.id, qty: 1 }])
      const yes = await ask(have, want); await yes.p.talk(yes.a, 'yes'); expect(await yes.cart()).toEqual([{ dishId: want.id, qty: 2 }]); expect(await recentOrders(db, await yes.p.at(), 10)).toEqual([])
    })
    test('is added from the first kitchen when that one makes it too', async () => {
      const [mine, theirs] = open.flatMap((x, i) => open.slice(i + 1).flatMap(y => { const d = x.slice(1).find(d => makes(y, d.baseName)); return d ? [[d, y.find(e => e.baseName === d.baseName)!] as const] : [] }))[0]!, first = open.flat().find(d => d.restaurantId === mine.restaurantId && d.id !== mine.id)!
      const t = await ask(first, theirs, call('get_menu', { restaurant_id: mine.restaurantId }), call('add_to_cart', { dish_id: mine.id })); expect(t.separate).toBeUndefined(); expect((await t.cart()).map(l => l.dishId).sort()).toEqual([first.id, mine.id].sort())
    })
  })
})

describe('incognito', () => {
  test('the order shows nowhere except in its own chat, or to someone holding its id', async () => {
    const p = await person(), a = await p.open(); await p.buy(a, one.id); const before = { usual: await usuals(db, p.userId), saved: await savedSoFar(db, p.userId), count: (await p.at()).orders }
    const x = await p.open(true), secret = await p.buy(x, two.id, 3), listed = async (chat?: string) => (await recentOrders(db, await p.at(chat), 10)).map(o => o.order_id)
    expect(await listed()).not.toContain(secret.order_id); expect(await listed(a)).not.toContain(secret.order_id); expect(await listed(x)).toContain(secret.order_id)
    expect({ usual: await usuals(db, p.userId), saved: await savedSoFar(db, p.userId), count: (await p.at()).orders }).toEqual(before); expect((await listChats(db, await p.at())).map(c => c.id)).toEqual([a])
    expect((await callTool(p.token, 'track_order')).data.order_id).not.toBe(secret.order_id); expect((await callTool(p.token, 'search_restaurants', { past_favourites: true })).data.favourites.map((f: any) => f.dish_id)).not.toContain(two.id)
    expect((await currentOrder(db, await p.at(x))).order_id).toBe(secret.order_id); expect((await trackOrder(db, p.userId, secret.order_id)).restaurant.id).toBe(two.restaurantId); expect((await recentChat(db, p.userId))?.id).toBe(a)
  })
  test('it earns no fifth-order discount, because it is not counted', async () => { const p = await person(); for (let i = 0; i < 4; i++) await p.buy(undefined, one.id); const x = await p.open(true); expect([(await p.at()).orders, (await p.at(x)).orders]).toEqual([4, 0]); await p.add(undefined, one.id, 20); expect(await code(previewOrder(db, await p.at(), new Date(), 'FIFTH75'))).toBe('OK'); await p.add(x, one.id, 20); expect(await code(previewOrder(db, await p.at(x), new Date(), 'FIFTH75'))).toBe('OFFER_INVALID') })
  test('ending it erases the talk, the cart and the bills, and the order loses its link', async () => {
    const p = await person(), x = await p.open(true); await p.talk(x, { action: 'add', dishId: three.id }); await p.talk(x, 'yes'); const cart = (await p.at(x)).cart.id, [o] = await db.select().from(orders).where(eq(orders.userId, p.userId)); expect(o).toMatchObject({ private: true, cartId: cart })
    expect(await db.select().from(traces).where(eq(traces.userId, p.userId))).toEqual([]); await deleteChat(db, p.userId, x)
    for (const rows of [await db.select().from(conversations).where(eq(conversations.id, x)), await db.select().from(carts).where(eq(carts.id, cart)), await db.select().from(confirmations).where(eq(confirmations.userId, p.userId))]) expect(rows).toEqual([])
    expect((await db.select().from(orders).where(eq(orders.id, o!.id)))[0]).toMatchObject({ private: true, cartId: null }); expect(await recentOrders(db, await p.at(), 10)).toEqual([])
  })
  test('it closes after an hour unused, and the sweep leaves other chats alone', async () => {
    const p = await person(), a = await p.open(), x = await p.open(true), when = later(INCOGNITO_MS + 1000); await p.add(x, one.id)
    expect(await code(authenticate(db, p.token, undefined, later(INCOGNITO_MS - 5000), x))).toBe('OK'); expect(await code(authenticate(db, p.token, undefined, when, x))).toBe('CHAT_GONE')
    await sweepIncognito(db); expect(await code(p.at(x))).toBe('OK'); await sweepIncognito(db, when); expect(await code(p.at(x))).toBe('CHAT_GONE'); expect(await code(p.at(a))).toBe('OK')
  })
  test('food rules hold there too', async () => { const p = await person(), x = await p.open(true), nutty = restaurantsIn('Bengaluru').filter(r => r.isOpen).flatMap(r => menuOf(r.id)).find(d => d.allergens.includes('peanut'))!; await updateProfile(db, p.userId, { ...(await p.at()).user, name: 'P', allergens: ['peanut'] }); expect(await code(p.add(x, nutty.id))).toBe('ALLERGEN') })
})
