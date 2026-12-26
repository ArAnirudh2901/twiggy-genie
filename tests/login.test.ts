import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { and, eq, inArray } from 'drizzle-orm'
import { MockLanguageModelV4 } from 'ai/test'
import { getDish, menuOf } from '@/domain/catalog'
import type { GenieEvent } from '@/domain/events'
import { runTurn, type TurnInput } from '@/server/agent/turn'
import { authenticate } from '@/server/auth'
import { bringChat } from '@/server/chats'
import type { Db } from '@/server/db/client'
import { carts, conversations, orders, tokens, users } from '@/server/db/schema'
import { call, first, HOME, kitchen, lifeOf, order, person, rest, second, visitor, type Person } from './browser'
import { openTestDb } from './db'
import { comeBack, googlePerson, start, who } from './google-login'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
spyOn(console, 'warn').mockImplementation(() => {})
const idOf = async (p: Person) => (await authenticate(db, p.cookie))!.user.id
const me = async (p: Person, chat: string | null = p.chat) => (await call({ path: 'api/me', cookie: p.cookie, headers: chat ? { 'x-twiggy-chat': chat } : {} })).json
const fill = (p: Person, id = first.id, quantity = 1) => rest(p, 'POST', ['cart'], { dish_id: id, quantity })
const live = (p: Person) => call({ path: 'api/place', method: 'PUT', cookie: p.cookie, body: { address: 'Flat 9, Rose Lane', ...HOME } })
const bill = async (p: Person) => (await rest(p, 'POST', ['orders', 'preview'], {})).json
const logIn = (p: { email: string; password: string }, as: Person) => call({ path: 'api/auth/login', method: 'POST', cookie: as.cookie, key: as.key, body: { email: p.email, password: p.password } })
async function say(p: Person, input: string | TurnInput) {
  const session = (await authenticate(db, p.cookie, ['session'], undefined, p.chat))!, ev: GenieEvent[] = [], silent = new MockLanguageModelV4({ doStream: async () => { throw new Error('no model in this test') } })
  for await (const e of runTurn({ db, token: p.cookie, session, conversationId: p.chat, models: [{ id: 'none', model: silent }] }, typeof input === 'string' ? { text: input } : input)) ev.push(e)
  return { ev, text: ev.map(e => (e.type === 'text' ? e.delta : '')).join(''), login: ev.find(e => e.type === 'login') as Extract<GenieEvent, { type: 'login' }> | undefined, has: (t: string) => ev.some(e => e.type === t) }
}
const ordersOf = async (p: Person) => (await db.select({ id: orders.id }).from(orders).where(eq(orders.userId, await idOf(p)))).length

describe('without a login', () => {
  test('you can fill a tiffin and see the bill, but no way of ordering works', async () => {
    const g = await visitor(); await live(g); await fill(g); const b = await bill(g); expect(b.confirmation_id).toStartWith('cnf_')
    const r = await rest(g, 'POST', ['orders'], { confirmation_id: b.confirmation_id }); expect([r.status, r.json.error.code]).toEqual([422, 'LOGIN_NEEDED'])
    const shown = await say(g, { action: 'bill' }); expect([shown.has('preview'), shown.text.endsWith('To place it, sign up or log in.')]).toEqual([true, true])
    for (const yes of ['yes', { action: 'confirm' } as TurnInput, 'haan kar do']) { const a = await say(g, yes); expect([a.login?.how, a.has('order')]).toEqual(['signup', false]); expect(a.text).toContain(yes === 'haan kar do' ? 'aapki dish saath aayegi' : 'Sign up or log in, and your dish comes with you') }
    expect(await ordersOf(g)).toBe(0); expect((await me(g)).cart.items).toHaveLength(1)
  })
  test('orders, invoices, the week plan, app tokens and incognito chats all ask for a login', async () => {
    const g = await visitor()
    const doors: [string, string, object?, object?][] = [['api/orders', 'GET'], ['api/orders/live', 'GET'], ['api/invoice/[id]', 'GET', undefined, { id: 'TWABCDEFGH' }], ['api/reorder', 'POST', { order_id: 'TWABCDEFGH' }], ['api/plan', 'POST', { max_price: 200 }], ['api/plan', 'DELETE'], ['api/mcp-token', 'POST'], ['api/chats', 'POST', { incognito: true }]]
    for (const [path, method, body, params] of doors) { const r = await call({ path, method, body: method === 'GET' ? undefined : (body ?? {}), params, cookie: g.cookie }); expect([path, method, r.status, r.json.error?.code]).toEqual([path, method, 403, 'LOGIN_NEEDED']) }
  })
  test('Genie answers questions about orders with a login, and never opens the place or order steps', async () => {
    const g = await visitor()
    for (const s of ['where is my order', 'show my last invoice', 'what about my previous meal', 'cancel my order', 'my usual', 'how long will it take to deliver my previous order']) { const a = await say(g, s); expect([s, a.login?.how, a.has('order'), a.has('invoices')]).toEqual([s, 'login', false, false]) }
  })
  test('a reopened chat shows the dishes and invoices that came with each answer, under the food rules of today', async () => {
    const m = await person('Again'), past = await order(m), offered = (r: Awaited<ReturnType<typeof say>>) => (r.ev.findLast(e => e.type === 'options') as Extract<GenieEvent, { type: 'options' }>).dishes.map(d => d.dish_id)
    const ids = offered(await say(m, 'biryani under 60 in 15 minutes')); await say(m, 'show my last invoice'); await say(m, 'who won the match'); const lines = (await me(m)).chat.history
    expect(lines.map((l: any) => [l.role, l.options?.map((d: any) => d.dish_id) ?? null, l.invoices ?? null])).toEqual([['user', null, null], ['assistant', ids, null], ['user', null, null], ['assistant', null, [past.id]], ['user', null, null], ['assistant', null, null]])
    await db.update(users).set({ diet: 'jain' }).where(eq(users.id, await idOf(m))); for (const d of (await me(m)).chat.history[1].options) expect(getDish(d.dish_id)!.jainFriendly).toBe(true)
    await db.update(users).set({ city: 'Delhi' }).where(eq(users.id, await idOf(m))); expect((await me(m)).chat.history[1].options).toEqual([])
  })
  test('no list of chats or orders is sent, and a new visit starts empty', async () => {
    const g = await visitor(); await fill(g); await say(g, 'show my cart'); const same = await me(g); expect([same.chats, same.orders, same.plan]).toEqual([[], [], []]); expect(same.chat.history.length).toBeGreaterThan(0); expect(same.cart.items).toHaveLength(1)
    const next = await me(g, null); expect(next.chat.id).not.toBe(g.chat); expect([next.chat.history, next.cart.items, next.chats]).toEqual([[], [], []])
    expect((await me(g, null)).chat.id).toBe(next.chat.id); expect((await me(g)).cart.items).toHaveLength(1)
  })
  test('the login ends with the browser, and after half a day at the latest', async () => {
    const g = await visitor(), m = await person('Stays'), until = async (p: Person) => (await db.select({ at: tokens.expiresAt }).from(tokens).where(and(eq(tokens.userId, await idOf(p)), eq(tokens.kind, 'session'))))[0]!.at.getTime() - Date.now()
    expect([lifeOf.has(g.cookie), lifeOf.get(g.cookie), lifeOf.get(m.cookie)]).toEqual([true, undefined, 30 * 86_400]); expect(await until(g)).toBeLessThanOrEqual(12 * 3_600_000); expect(await until(m)).toBeGreaterThan(29 * 86_400_000)
  })
})

describe('the tiffin comes along', () => {
  test('signing up keeps the same chat, and then the order goes through', async () => {
    const g = await visitor(); await live(g); await fill(g, first.id, 2); await say(g, { action: 'bill' }); await say(g, 'yes')
    const email = `join-${process.pid}@test.dev`, r = await call({ path: 'api/auth/signup', method: 'POST', cookie: g.cookie, key: g.key, body: { email, password: 'correct horse', name: 'Joiner', diet: 'nonveg', allergens: [], city: 'Bengaluru' } }), m: Person = { ...g, email, cookie: r.session! }
    expect([r.status, r.json.chat.id, r.json.chats.length, r.json.cart.items[0].quantity]).toEqual([201, g.chat, 1, 2]); expect(lifeOf.get(m.cookie)).toBe(30 * 86_400); expect(await authenticate(db, g.cookie)).toBeNull()
    expect((await say(m, { action: 'bill' })).has('preview')).toBe(true); expect((await say(m, 'yes')).has('order')).toBe(true); expect(await ordersOf(m)).toBe(1)
  })
  test('logging in moves the open chat into the account once, without the old bill', async () => {
    const m = await person('Back'), past = await order(m), g = await visitor(); await live(g); await fill(g, second.id, 2); const old = await bill(g); await say(g, { action: 'bill' })
    const link = (await call({ path: 'api/group', method: 'POST', body: {}, cookie: g.cookie, headers: { 'x-twiggy-chat': g.chat } })).json.path.split('/').pop() as string, guestId = await idOf(g)
    const r = await logIn(m, g), now: Person = { ...m, cookie: r.session!, key: g.key, chat: g.chat }; expect([r.status, r.json.brought, r.json.chat.id, r.json.user.email, r.json.cart.items.map((i: any) => [i.dish_id, i.quantity])]).toEqual([200, true, g.chat, m.email, [[second.id, 2]]])
    expect(r.json.chats.map((c: any) => c.id).sort()).toEqual([m.chat, g.chat].sort()); expect(r.json.orders[0].order_id).toBe(past.id); expect(await authenticate(db, g.cookie)).toBeNull()
    expect((await rest(now, 'POST', ['orders'], { confirmation_id: old.confirmation_id })).json.error.code).toBe('CONFIRMATION_INVALID'); const y = await say(now, 'yes'); expect([y.has('order'), y.has('preview')]).toEqual([false, true])
    expect((await call({ path: 'api/group/[token]', params: { token: link } })).status).toBe(200); expect((await say(now, 'yes')).has('order')).toBe(true)
    expect(await db.select().from(conversations).where(eq(conversations.userId, guestId))).toHaveLength(0); expect((await authenticate(db, m.cookie))!.cart.main).toBe(true)
  })
  test('continuing with Google does the same for a known account, and keeps the guest for a new one', async () => {
    const known = await googlePerson('back'), g = await visitor(); await fill(g); const back = await comeBack(g.key!, await start(g.key!, { cookie: g.cookie }), known, { cookie: g.cookie }); expect(back.to).toBe('/genie?google=back')
    const now = await me({ ...g, cookie: back.session! }); expect([now.user.email, now.cart.items.length, now.chats.length]).toEqual([known.email, 1, 2])
    const h = await visitor(); await fill(h); const kept = await comeBack(h.key!, await start(h.key!, { cookie: h.cookie }), who('fresh'), { cookie: h.cookie }); expect(kept.to).toBe('/genie?google=kept'); expect((await me({ ...h, cookie: kept.session! })).cart.items).toHaveLength(1); expect(lifeOf.get(kept.session!)).toBe(30 * 86_400)
  })
  test('the rules of the account win over what the guest picked', async () => {
    const meat = menuOf(kitchen.id).find(d => d.vegType === 'nonveg'), nuts = meat ?? first, m = await person('Strict', meat ? { diet: 'veg' } : { allergens: nuts.allergens }), g = await visitor(); await live(g); await fill(g, nuts.id)
    const r = await logIn(m, g); expect(r.json.brought).toBe(true); const b = await rest({ ...m, cookie: r.session!, key: g.key, chat: g.chat }, 'POST', ['orders', 'preview'], {}); expect(b.status).toBe(422); expect(['DIET', 'ALLERGEN']).toContain(b.json.error.code)
  })
  test('an empty visit leaves nothing behind in the account', async () => { const m = await person('Clean'), g = await visitor(), r = await logIn(m, g); expect([r.json.brought, r.json.chats.length]).toEqual([false, 1]) })
  test('a wrong password moves nothing', async () => { const m = await person('Safe'), g = await visitor(); await fill(g); expect((await logIn({ ...m, password: 'not this one' }, g)).status).toBe(401); expect((await me(g)).cart.items).toHaveLength(1); expect((await me(m)).chats).toHaveLength(1) })
  test('ten logins at once move one chat once, and an account is never emptied into another', async () => {
    const m = await person('Many'), g = await visitor(); await fill(g); const [gid, mid] = [await idOf(g), await idOf(m)]
    expect((await Promise.all(Array.from({ length: 10 }, () => bringChat(db, gid, mid)))).filter(Boolean)).toHaveLength(1); expect(await db.select().from(carts).where(and(eq(carts.userId, mid), eq(carts.main, true)))).toHaveLength(1)
    const other = await person('Other'); await fill(other); expect(await bringChat(db, await idOf(other), mid)).toBe(false); expect((await me(other)).cart.items).toHaveLength(1)
    expect(await db.select().from(users).where(inArray(users.id, [gid, mid]))).toHaveLength(2)
  })
})
