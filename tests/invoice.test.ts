import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { GenieEvent } from '@/domain/events'
import { invoicesIn } from '@/server/agent/quick'
import { runTurn } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import type { Db } from '@/server/db/client'
import { orderEvents, orderItems, orders } from '@/server/db/schema'
import type { Invoice } from '@/server/invoice'
import { InvoiceBody } from '@/ui/Invoice'
import { Steps } from '@/ui/Tiffin'
import { call, first, kitchen, order, person, rest, useTool, type Person } from './browser'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
spyOn(console, 'warn').mockImplementation(() => {})
const page = (p: Person | null, id: string) => call({ path: 'api/invoice/[id]', url: `/api/invoice/${id}`, params: { id }, cookie: p?.cookie })
const tokenOf = async (p: Person) => (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
const arrive = (id: string) => db.update(orderEvents).set({ at: new Date(Date.now() - 1000) }).where(eq(orderEvents.orderId, id))
const ask = async (p: Person, ...inputs: (string | { action: 'confirm' })[]) => {
  let ev: GenieEvent[] = []
  for (const i of inputs) { ev = []; for await (const e of runTurn({ db, token: p.cookie, session: (await authenticate(db, p.cookie, undefined, undefined, p.chat))!, conversationId: p.chat, models: [] }, typeof i === 'string' ? { text: i } : i)) ev.push(e) }
  return { ev, list: (ev.find(e => e.type === 'invoices') as any)?.invoices as Invoice[] | undefined, said: ev.flatMap(e => (e.type === 'text' ? [e.delta] : [])).join('') }
}

describe('an invoice', () => {
  test('adds up, and only shows a delivery time after the food has arrived', async () => {
    const p = await person('Bill'), { id } = await order(p), a = (await page(p, id)).json as Invoice
    expect(a).toMatchObject({ order_id: id, restaurant: kitchen.name, delivered_at: null, cancelled_at: null, items: [{ name: first.name, quantity: 1, unit_price: first.price, amount: first.price }] })
    expect(a.items.reduce((s, i) => s + i.amount, 0)).toBe(a.subtotal); expect(a.subtotal - a.discount).toBe(a.total); expect(a.charged).toBe(a.total); expect(a.address).toContain(p.address); expect(a.url).toEndWith(`/invoice/${id}`)
    await arrive(id); expect((await page(p, id)).json.delivered_at).toBeString()
  })
  test('of a cancelled order charges nothing', async () => { const p = await person('Undo'), { id } = await order(p); await rest(p, 'POST', ['orders', id, 'cancel'], {}); expect((await page(p, id)).json).toMatchObject({ status: 'CANCELLED', charged: 0, delivered_at: null, cancelled_at: expect.any(String) }) })
  test('with a discount names the offer', async () => {
    const p = await person('Offer'), { id } = await order(p); await db.update(orders).set({ discount: 40, total: first.price - 40, offerCode: 'SAVE10' }).where(eq(orders.id, id)); const i = (await page(p, id)).json as Invoice
    expect(i).toMatchObject({ subtotal: first.price, discount: 40, offer_code: 'SAVE10', total: first.price - 40 }); const html = renderToStaticMarkup(createElement(InvoiceBody, { i })); expect(html).toContain('Discount, SAVE10'); expect(html).toContain(`₹${first.price - 40}`)
  })
  test('opens only for the person who ordered', async () => {
    const p = await person('Owner'), q = await person('Other'), { id } = await order(p), t = await tokenOf(q)
    expect((await page(q, id)).status).toBe(404); expect((await page(null, id)).status).toBe(401); for (const bad of ['TW1', "TW' or 1=1", '../me', id.toLowerCase()]) expect((await page(p, bad)).status).toBe(400)
    expect((await useTool(t, 'get_invoices', { order_id: id })).data.error.code).toBe('NOT_FOUND'); expect((await useTool(t, 'get_invoices', { before: id })).data.invoices).toEqual([]); expect((await useTool(t, 'get_invoices')).data).toEqual({ invoices: [], more: false })
    expect((await ask(q, `invoice for order ${id}`)).said).toBe('No order of yours has that number.')
  })
})

describe('invoices for a connected app', () => {
  test('come newest first, in pages, without the names of friends', async () => {
    const p = await person('App'), t = await tokenOf(p), ids: string[] = []; for (let i = 0; i < 3; i++) { ids.unshift((await order(p)).id); await Bun.sleep(3) }
    await db.update(orderItems).set({ addedBy: 'Friend Name' }).where(eq(orderItems.orderId, ids[0]!)); expect((await page(p, ids[0]!)).json.items[0].added_by).toBe('Friend Name')
    const one = (await useTool(t, 'get_invoices', { limit: 2 })).data; expect(one.invoices.map((i: Invoice) => i.order_id)).toEqual(ids.slice(0, 2)); expect(one.more).toBe(true); expect(JSON.stringify(one)).not.toContain('Friend Name')
    const two = (await useTool(t, 'get_invoices', { before: ids[1], limit: 2 })).data; expect([two.invoices.map((i: Invoice) => i.order_id), two.more]).toEqual([[ids[2]], false]); expect((await useTool(t, 'get_invoices', { restaurant_id: 'R999' })).data.invoices).toEqual([])
  })
  test('never list an incognito order, but its own number finds it', async () => {
    const p = await person('Hidden'), t = await tokenOf(p), { id } = await order(p); await db.update(orders).set({ private: true }).where(eq(orders.id, id))
    expect((await useTool(t, 'get_invoices')).data.invoices).toEqual([]); expect((await ask(p, 'show my last invoice')).list).toBeUndefined(); expect((await useTool(t, 'get_invoices', { order_id: id })).data.invoices[0].order_id).toBe(id); expect((await page(p, id)).status).toBe(200)
  })
  test('are not offered to test tokens', async () => { const { token } = await createEvalUser(db, evalProfile.parse({ city: 'Bengaluru', diet: 'nonveg' })); expect((await useTool(token, 'get_invoices')).data).not.toHaveProperty('invoices') })
})

describe('invoices in Genie', () => {
  test('one, several, or one kitchen, without any model', async () => {
    const p = await person('Chat'); expect((await ask(p, 'show my last invoice')).said).toContain('no orders yet'); const ids: string[] = []; for (let i = 0; i < 2; i++) { ids.unshift((await order(p)).id); await Bun.sleep(3) }
    const one = await ask(p, 'mera pichla bill dikhao'); expect(one.list!.map(i => i.order_id)).toEqual([ids[0]!]); expect(one.said).toContain(kitchen.name); const done = one.ev.at(-1) as any; expect(done.stats.llm_calls).toBe(0)
    expect((await ask(p, 'show my invoices')).list!.map(i => i.order_id)).toEqual(ids); expect((await ask(p, `invoice from ${kitchen.name}`)).list).toHaveLength(1); expect((await ask(p, 'invoice from Taj Mahal')).said).toBe('You have no orders from Taj Mahal.'); expect((await ask(p, `bill for ${ids[1]}`)).list![0]!.order_id).toBe(ids[1]!)
  })
  test('a "yes" after looking at an invoice places nothing', async () => {
    const p = await person('Safe'); await order(p); await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 2, mode: 'set' }); const bill = await ask(p, 'show my bill'); expect(bill.list).toBeUndefined()
    const after = await ask(p, 'show my last invoice', 'yes'); expect(after.ev.some(e => e.type === 'order')).toBe(false); expect(await db.select().from(orders).where(eq(orders.userId, (await authenticate(db, p.cookie))!.user.id))).toHaveLength(1)
  })
  test.each(['show my bill', 'bill', 'repeat my last order', 'cancel my last order', 'track my order', '2 idli and send me the invoice', 'masala dosa', 'same as last time', 'biryani under 300', 'my past order again'])('%p does not ask for an invoice', t => expect(invoicesIn(t, 'Bengaluru')).toBeNull())
  test.each([['my last 3 invoices', 3], ['last two receipts', 2], ['order history', 5], ['show 99 invoices', 12], ['invoice', 1]])('%p shows %p', (t, n) => expect(invoicesIn(t, 'Bengaluru')!.args.limit).toBe(n))
})

describe('the steps of an order', () => {
  test('a step that has not happened has no time', async () => {
    const p = await person('Steps'), { id } = await order(p), o = (await rest(p, 'GET', ['orders', id])).json, html = renderToStaticMarkup(createElement(Steps, { order: o }))
    expect(html.match(/<li/g)).toHaveLength(5); expect(html).toContain('Delivered'); expect(html.match(/<time/g)).toHaveLength(1)
    await arrive(id); expect(renderToStaticMarkup(createElement(Steps, { order: (await rest(p, 'GET', ['orders', id])).json })).match(/<time/g)).toHaveLength(5)
  })
})
