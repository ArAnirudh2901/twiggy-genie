import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { authenticate, createEvalUser, evalProfile, hashToken } from '@/server/auth'
import { decideApproval, mustAsk } from '@/server/approvals'
import type { Db } from '@/server/db/client'
import { approvals, confirmations, orderEvents, orders, tokens, users } from '@/server/db/schema'
import { Device, proofFor } from './authenticator'
import { call, first, newKey, order, person, rest, second, useTool, type Person } from './browser'
import { openTestDb } from './db'

/** The app is hostile here, or it was tricked. It holds a valid key and still may not spend or destroy anything without a press on our own page, and an order needs a passkey as well. */
let db: Db
const quiet = (['log', 'warn', 'error'] as const).map(k => spyOn(console, k).mockImplementation(() => {}))
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
afterAll(() => quiet.forEach(q => q.mockRestore()))
const appOf = async (p: Person) => (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
const idOf = async (p: Person) => (await authenticate(db, p.cookie))!.user.id
const api = (t: string, method: string, path: string[], body?: unknown) => call({ path: 'api/v1/[...path]', url: `/api/v1/${path.join('/')}`, method, params: { path }, body, key: null, headers: { authorization: `Bearer ${t}` } })
const asked = async (p: Person) => (await call({ path: 'api/me', cookie: p.cookie })).json.approval
const devices = new Map<string, Device>(), deviceOf = (p: Pick<Person, 'cookie'>) => { if (!devices.has(p.cookie)) devices.set(p.cookie, new Device()); return devices.get(p.cookie)! }
/** A press by an honest person. What they are asked for, their own device confirms. */
const press = async (p: Pick<Person, 'cookie'>, body: { id: string; allow: boolean; sure?: boolean; disconnect?: boolean; incognito?: boolean }, more: object = {}) => { const q = body.allow && !('key' in more || 'headers' in more) ? await asked(p as Person) : null; return call({ path: 'api/approve', method: 'POST', cookie: p.cookie, body: { ...body, ...(q ? proofFor(q.passkey, deviceOf(p)) : {}) }, ...more }) }
const placed = async (p: Person) => (await db.select().from(orders).where(eq(orders.userId, await idOf(p)))).length
async function bill(t: string, quantity = 1): Promise<string> { await useTool(t, 'add_to_cart', { dish_id: first.id, quantity, mode: 'set' }); return (await useTool(t, 'preview_order')).data.confirmation_id }
const place = (t: string, id: string) => useTool(t, 'place_order', { confirmation_id: id })
async function setUp(name: string) { const p = await person(name), t = await appOf(p); return { p, t } }

describe('an app that wants to order', () => {
  test('gets a link, and the order exists only after the person’s press', async () => {
    const { p, t } = await setUp('Asks'), id = await bill(t), a = await place(t, id); expect(a.data).toMatchObject({ status: 'waiting_for_user', order: null, confirmation_id: id }); expect(a.data.approve_at).toEndWith('/genie?approve'); expect(a.data.approve_at).not.toContain(id)
    for (let i = 0; i < 5; i++) expect((await place(t, id)).data.status).toBe('waiting_for_user')
    expect(await placed(p)).toBe(0); expect((await db.select().from(approvals).where(eq(approvals.userId, await idOf(p)))).length).toBe(1)
    const q = await asked(p); expect(q).toMatchObject({ action: 'place', items: [{ name: first.name, quantity: 1 }], reasons: [] }); expect(JSON.stringify(q)).not.toContain(id)
    const yes = await press(p, { id: q.id, allow: true }); expect(yes.json.order.status).toBe('PLACED'); expect(await asked(p)).toBeNull(); expect(await placed(p)).toBe(1)
    const r = await place(t, id); expect(r.data).toMatchObject({ status: 'placed', order: { order_id: yes.json.order.order_id } }); expect(await placed(p)).toBe(1)
  })
  test('finds no way around it: REST, twenty calls at once, a made-up approval, its own key on our page', async () => {
    const { p, t } = await setUp('Around'), id = await bill(t); expect((await api(t, 'POST', ['orders'], { confirmation_id: id })).json.status).toBe('waiting_for_user')
    const many = await Promise.all(Array.from({ length: 20 }, () => place(t, id))); expect(many.every(r => r.data.status === 'waiting_for_user')).toBe(true)
    for (const extra of [{ sure: true }, { approved: true }, { allow: true }, { step: 2 }]) expect((await useTool(t, 'place_order', { confirmation_id: id, ...extra })).data.status).not.toBe('placed')
    const q = await asked(p); for (const c of [{ cookie: '', headers: { authorization: `Bearer ${t}` } }, { cookie: t }, { key: null }, { key: newKey() }, { headers: { 'sec-fetch-site': 'cross-site' } }, { headers: { origin: 'https://evil.example' } }]) expect((await press(p, { id: q.id, allow: true }, c)).status).toBeGreaterThanOrEqual(400)
    expect(await placed(p)).toBe(0)
  }, 30_000)
  test('a bill above ₹2,000 needs the person to say yes twice, and the app cannot say either', async () => {
    const { p, t } = await setUp('Large'), n = Math.ceil(2100 / first.price); if (n > 20) await useTool(t, 'add_to_cart', { dish_id: second.id, quantity: 20 })
    const id = await bill(t, Math.min(n, 20)), r = await place(t, id); expect(r.data.status).toBe('waiting_for_user'); const q = await asked(p); expect(q.reasons).toContain('ABOVE_2000')
    expect((await press(p, { id: q.id, allow: true })).status).toBe(400); expect(await placed(p)).toBe(0); expect((await press(p, { id: q.id, allow: true, sure: true })).status).toBe(200); expect((await place(t, id)).data.status).toBe('placed'); expect(await placed(p)).toBe(1)
  })
  test('is told no after a refusal, and is stopped after three', async () => {
    const { p, t } = await setUp('Nags'); for (let i = 0; i < 3; i++) { const id = await bill(t); await place(t, id); expect((await press(p, { id: (await asked(p)).id, allow: false })).status).toBe(200); expect((await place(t, id)).data.error.code).toBe('REFUSED'); expect(await asked(p)).toBeNull() }
    const stop = (await place(t, await bill(t))).data.error; expect(stop.code).toBe('RATE_LIMITED'); expect(stop.retry_after_seconds).toBeGreaterThan(3000); expect(await asked(p)).toBeNull(); expect(await placed(p)).toBe(0)
  })
  test('refuse and disconnect ends its key at once', async () => {
    const { p, t } = await setUp('Cut'); await place(t, await bill(t)); expect((await press(p, { id: (await asked(p)).id, allow: false, disconnect: true })).status).toBe(200); expect((await useTool(t, 'view_cart')).status).toBe(401)
  })
  test('cannot swap the food after asking, or use a bill that ran out', async () => {
    const { p, t } = await setUp('Swap'), id = await bill(t); await place(t, id); const q = await asked(p); await useTool(t, 'add_to_cart', { dish_id: first.id, quantity: 9, mode: 'set' })
    const r = await press(p, { id: q.id, allow: true }); expect([r.status, r.json.error.code]).toEqual([422, 'CART_CHANGED']); expect(await placed(p)).toBe(0); expect((await place(t, id)).data.error.code).toBe('CART_CHANGED')
    const next = await bill(t); await place(t, next); const w = await asked(p); await db.update(approvals).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(approvals.id, w.id)); await db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(confirmations.id, next))
    expect((await press(p, { id: w.id, allow: true })).status).toBe(404); expect((await place(t, next)).data.error.code).toBe('CONFIRMATION_EXPIRED'); expect(await placed(p)).toBe(0)
  })
  test('a newer question replaces the older one, whose press then does nothing', async () => {
    const { p, t } = await setUp('Newer'); await place(t, await bill(t, 1)); const old = await asked(p); await place(t, await bill(t, 2)); const q = await asked(p); expect(q.id).not.toBe(old.id); expect(q.items[0].quantity).toBe(2)
    expect((await press(p, { id: old.id, allow: true })).status).toBe(404); expect(await placed(p)).toBe(0)
  })
  test('ten presses at once place one order, and a yes against a no has one winner', async () => {
    const { p, t } = await setUp('Double'); await place(t, await bill(t)); const q = await asked(p), all = await Promise.all(Array.from({ length: 10 }, () => press(p, { id: q.id, allow: true }))); expect(all.filter(r => r.status === 200).length).toBe(1); expect(await placed(p)).toBe(1)
    await place(t, await bill(t)); const w = await asked(p), [yes, no] = await Promise.all([press(p, { id: w.id, allow: true }), press(p, { id: w.id, allow: false })]); expect([yes!.status, no!.status].sort()).toEqual([200, 404]); expect(await placed(p)).toBe(yes!.status === 200 ? 2 : 1)
  })
  test('nobody else can see or answer the question', async () => {
    const { p, t } = await setUp('Owner'), b = await person('Other'); await place(t, await bill(t)); const q = await asked(p); expect(await asked(b)).toBeNull(); for (const allow of [true, false]) expect((await press(b, { id: q.id, allow })).status).toBe(404); expect((await asked(p)).id).toBe(q.id)
  })
  test('a fault of ours does not eat the person’s yes', async () => {
    const { p, t } = await setUp('Fault'); await place(t, await bill(t)); await press(p, { id: (await asked(p)).id, allow: true }); await place(t, await bill(t)); const q = await asked(p), user = (await authenticate(db, p.cookie))!.user, broken = new Proxy(db, { get: (o, k) => (k === '$client' ? undefined : k === 'transaction' ? () => Promise.reject(new Error('gone')) : Reflect.get(o, k)) }) as Db
    await expect(decideApproval(broken, user, { id: q.id, allow: true, sure: false, disconnect: false, signed: deviceOf(p).sign(q.passkey) })).rejects.toThrow('gone')
    expect((await press(p, { id: q.id, allow: true })).status).toBe(200); expect(await placed(p)).toBe(2)
  })
})

describe('an app that wants to cancel', () => {
  test('needs the press too, and the order goes on until then', async () => {
    const p = await person('Keeps'), t = await appOf(p), { id } = await order(p), r = await useTool(t, 'cancel_order', { order_id: id }); expect(r.data).toMatchObject({ order_id: id, status: 'PLACED' }); expect(r.data.message).toContain('NOT cancelled'); expect((await api(t, 'POST', ['orders', id, 'cancel'], {})).json.approve_at).toBeString()
    expect((await rest(p, 'GET', ['orders', id])).json.status).toBe('PLACED'); const q = await asked(p); expect(q).toMatchObject({ action: 'cancel' }); expect(q.items.length).toBeGreaterThan(0); expect((await press(p, { id: q.id, allow: true })).json.order.status).toBe('CANCELLED'); const done = (await useTool(t, 'cancel_order', { order_id: id })).data; expect([done.status, done.approve_at]).toEqual(['CANCELLED', undefined])
  })
  test('hears no when the person refuses, and cannot ask once the kitchen cooks', async () => {
    const p = await person('Cooks'), t = await appOf(p), { id } = await order(p); await useTool(t, 'cancel_order', { order_id: id }); await press(p, { id: (await asked(p)).id, allow: false }); expect((await useTool(t, 'cancel_order', { order_id: id })).data.error.code).toBe('REFUSED')
    await db.update(orderEvents).set({ at: new Date(Date.now() - 1000) }).where(eq(orderEvents.orderId, id)); expect((await useTool(t, 'cancel_order', { order_id: id })).data.error.code).toBe('TOO_LATE')
  })
})

describe('who does not have to ask', () => {
  test('only the web app and test tokens, and a kind added later has to', () => { expect((['session', 'eval', 'mcp', 'oauth', 'group', 'new'] as any[]).map(kind => mustAsk({ kind, user: { passkeyAlways: false } }))).toEqual([false, false, true, true, true, true]); expect((['session', 'eval'] as const).map(kind => mustAsk({ kind, user: { passkeyAlways: true } }))).toEqual([true, false]) })
  test('a test token places and cancels by itself, large bills included', async () => {
    const { token: t } = await createEvalUser(db, evalProfile.parse({ city: 'Bengaluru', diet: 'nonveg' })), a = await place(t, await bill(t)); expect(a.data.status).toBe('placed'); const c = (await useTool(t, 'cancel_order', { order_id: a.data.order.order_id })).data; expect([c.status, 'message' in c, 'approve_at' in c]).toEqual(['CANCELLED', false, false])
    await useTool(t, 'add_to_cart', { dish_id: second.id, quantity: 20 }); const two = await place(t, await bill(t, 20)); if (two.data.status === 'second_confirmation_required') expect((await place(t, two.data.confirmation_id)).data.status).toBe('placed'); else expect(two.data.status).toBe('placed')
    const [row] = await db.select({ userId: tokens.userId }).from(tokens).where(eq(tokens.hash, hashToken(t))); expect((await db.select().from(approvals).where(eq(approvals.userId, row!.userId))).length).toBe(0); expect((await db.select().from(users).where(eq(users.id, row!.userId)))[0]!.isEval).toBe(true)
  })
})
