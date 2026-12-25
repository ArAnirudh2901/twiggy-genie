import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import type { Db } from '@/server/db/client'
import { coupons, orderEvents, orders } from '@/server/db/schema'
import { Device, proofFor } from './authenticator'
import { call, first, mcp, order, person, rest, useTool, type Person } from './browser'
import { openTestDb } from './db'

/** An order that the person wants to keep to themselves, placed by a connected app. */
let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
spyOn(console, 'warn').mockImplementation(() => {})
const me = async (p: Person) => (await call({ path: 'api/me', cookie: p.cookie })).json
const idOf = async (p: Person) => (await authenticate(db, p.cookie))!.user.id
async function setUp(name: string) { const p = await person(name); return { p, t: (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string, d: new Device() } }
type Rig = Awaited<ReturnType<typeof setUp>>
/** The app asks. `incognito` is what it says, `press` is what the person ticks on our page. */
async function buy({ p, t, d }: Rig, incognito?: boolean, press?: boolean, offer_code?: string) {
  await useTool(t, 'add_to_cart', { dish_id: first.id, quantity: 1, mode: 'set' }); const bill = (await useTool(t, 'preview_order', { ...(incognito === undefined ? {} : { incognito }), ...(offer_code ? { offer_code } : {}) })).data, asked = await useTool(t, 'place_order', { confirmation_id: bill.confirmation_id }), q = (await me(p)).approval
  const r = await call({ path: 'api/approve', method: 'POST', cookie: p.cookie, body: { id: q.id, allow: true, ...(press === undefined ? {} : { incognito: press }), ...proofFor(q.passkey, d) } }); return { bill, asked, q, r, id: r.json?.order?.order_id as string, again: () => useTool(t, 'place_order', { confirmation_id: bill.confirmation_id }) }
}
/** Everything that this person, their chats or their apps can list. */
async function everywhere({ p, t }: Rig) {
  const chat = (await call({ path: 'api/chats', method: 'POST', cookie: p.cookie, body: {} })).json
  return JSON.stringify([await me(p), chat, (await call({ path: 'api/orders', cookie: p.cookie })).json, (await call({ path: 'api/me/export', cookie: p.cookie })).json.orders, (await useTool(t, 'past_orders')).data, (await useTool(t, 'get_profile')).data, (await useTool(t, 'track_order')).data, (await useTool(t, 'search_restaurants', { past_favourites: true })).data, (await rest(p, 'GET', ['orders', 'latest'])).json])
}

describe('an incognito order from an app', () => {
  test('is in no list anywhere, and only its number finds it', async () => {
    const rig = await setUp('Secret'), a = await buy(rig, true); expect(a.q.incognito).toBe(true); expect(a.r.json.order).toMatchObject({ status: 'PLACED', incognito: true }); const seen = await everywhere(rig); expect(seen).not.toContain(a.id); expect((await useTool(rig.t, 'track_order')).data.error.code).toBe('NOT_FOUND')
    expect((await call({ path: 'api/orders', cookie: rig.p.cookie })).json.orders).toEqual([]); expect((await useTool(rig.t, 'past_orders')).data).toEqual({ orders: [], more: false }); const m = await me(rig.p); expect([m.orders, m.stats?.saved ?? 0]).toEqual([[], 0])
    expect((await useTool(rig.t, 'track_order', { order_id: a.id })).data).toMatchObject({ order_id: a.id, incognito: true }); expect((await call({ path: 'api/orders/live', url: `/api/orders/live?ids=${a.id}`, cookie: rig.p.cookie })).json.orders[0].order_id).toBe(a.id)
    // The app that asked hears the number, because nothing else leads back to the order.
    const again = (await a.again()).data; expect([again.status, again.order.order_id]).toEqual(['placed', a.id]); expect(again.message).toContain('in no list'); const other = await person('Reader'); expect((await rest(other, 'GET', ['orders', a.id])).status).toBe(404)
    expect((await call({ path: 'api/me/export', cookie: rig.p.cookie })).json).toMatchObject({ orders: [] })
  })
  test('the person decides: they can hide what the app did not, and show what the app wanted hidden', async () => {
    const rig = await setUp('Decides'), hidden = await buy(rig, undefined, true), shown = await buy(rig, true, false); expect(hidden.q.incognito).toBe(false); expect([hidden.r.json.order.incognito, shown.r.json.order.incognito]).toEqual([true, undefined]); const seen = await everywhere(rig); expect(seen).not.toContain(hidden.id); expect(seen).toContain(shown.id)
  })
  test('a normal order stays normal, and is listed with every change of its status', async () => {
    const rig = await setUp('Normal'), a = await buy(rig); expect(a.r.json.order).not.toHaveProperty('incognito'); await rest(rig.p, 'POST', ['orders', a.id, 'cancel'], {}); const [o] = (await useTool(rig.t, 'past_orders')).data.orders; expect(o).toMatchObject({ order_id: a.id, status: 'CANCELLED', dishes: [{ dish_id: first.id, quantity: 1 }] }); expect(o.changes.map((c: any) => c.status)).toEqual(['PLACED', 'CANCELLED']); expect(o.changes.every((c: any) => Date.parse(c.at) <= Date.now())).toBe(true)
    const old = await buy(rig); await db.update(orderEvents).set({ at: new Date(Date.now() - 1000) }).where(eq(orderEvents.orderId, old.id)); const list = (await call({ path: 'api/orders', cookie: rig.p.cookie })).json.orders; expect(list.map((x: any) => x.order_id)).toEqual([old.id, a.id]); expect(list[0].timeline.map((x: any) => x.status)).toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'])
  })
  test('can be cancelled by its number, and the page for that shows it is incognito', async () => {
    const rig = await setUp('Undo'), a = await buy(rig, true); await useTool(rig.t, 'cancel_order', { order_id: a.id }); const q = (await me(rig.p)).approval; expect(q).toMatchObject({ action: 'cancel', incognito: true }); expect((await call({ path: 'api/approve', method: 'POST', cookie: rig.p.cookie, body: { id: q.id, allow: true } })).json.order.status).toBe('CANCELLED')
  })
  test('cannot use a reward, and does not count towards one', async () => {
    const rig = await setUp('Reward'), id = await idOf(rig.p); for (let i = 0; i < 4; i++) await buy(rig, true); await db.insert(coupons).values({ userId: id, amount: 200, source: `test-${id}`, expiresAt: new Date(Date.now() + 86_400_000) })
    await useTool(rig.t, 'add_to_cart', { dish_id: first.id, quantity: 3, mode: 'set' }); expect((await useTool(rig.t, 'view_cart')).data.offer.code).not.toBe('FIFTH75'); for (const offer_code of ['FRIEND200', 'FIFTH75']) expect((await useTool(rig.t, 'preview_order', { incognito: true, offer_code })).data.error.code).toBe('OFFER_INVALID')
    expect(JSON.stringify((await useTool(rig.t, 'preview_order', { incognito: true })).data)).not.toMatch(/FRIEND200|FIFTH75/)
    // A normal bill with the coupon cannot be switched to incognito by the press either, and the coupon stays.
    const bill = (await useTool(rig.t, 'preview_order', { offer_code: 'FRIEND200' })).data; expect(bill.confirmation_id).toBeString(); await useTool(rig.t, 'place_order', { confirmation_id: bill.confirmation_id }); const q = (await me(rig.p)).approval; expect(q.incognito_fixed).toBe('reward'); const press = (incognito: boolean) => call({ path: 'api/approve', method: 'POST', cookie: rig.p.cookie, body: { id: q.id, allow: true, sure: true, incognito, ...proofFor(q.passkey, rig.d) } })
    expect((await press(true)).status).toBe(400); expect((await db.select().from(coupons).where(eq(coupons.userId, id)))[0]!.usedAt).toBeNull(); expect((await press(false)).status).toBe(200); expect((await db.select().from(coupons).where(eq(coupons.userId, id)))[0]!.usedAt).not.toBeNull()
  })
  test('is not an option for test tokens, whose tools say nothing about it', async () => {
    const { token } = await createEvalUser(db, evalProfile.parse({ city: 'Bengaluru', diet: 'nonveg' })), list = JSON.stringify((await mcp(token, 'tools/list')).json); expect(list).not.toContain('incognito'); await useTool(token, 'add_to_cart', { dish_id: first.id, quantity: 1 })
    const bill = await useTool(token, 'preview_order', { incognito: true }), o = (await useTool(token, 'place_order', { confirmation_id: bill.data.confirmation_id })).data.order; expect(o).not.toHaveProperty('incognito'); expect((await db.select().from(orders).where(eq(orders.id, o.order_id)))[0]!.private).toBe(false); expect((await useTool(token, 'track_order')).data.order_id).toBe(o.order_id)
  })
})
test('an incognito chat stays as it was: only that chat lists its orders', async () => {
  const p = await person('Chat'), c = (await call({ path: 'api/chats', method: 'POST', cookie: p.cookie, body: { incognito: true } })).json, hidden = c.chat?.id ?? c.id, o = await order({ ...p, chat: hidden }); expect((await rest({ ...p, chat: hidden }, 'GET', ['orders', 'latest'])).json).toMatchObject({ order_id: o.id, incognito: true }); expect((await rest(p, 'GET', ['orders', 'latest'])).status).toBe(404); expect(JSON.stringify((await call({ path: 'api/orders', cookie: p.cookie })).json)).not.toContain(o.id)
})
