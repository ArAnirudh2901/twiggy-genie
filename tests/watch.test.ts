import { describe, expect, test } from 'bun:test'
import type { OrderView } from '@/server/commerce'
import { watchOrders } from '@/server/watch'
import { call, order, person, rest } from './browser'

const at = (status: string, due = 60_000): OrderView => ({ order_id: 'TWABCDEFGH', status, restaurant: { id: 'R001', name: 'A kitchen' }, items: [], total: 100, discount: 0, address: 'Home', eta_minutes: 20, placed_at: new Date().toISOString(), can_cancel: false, timeline: [{ status: 'DELIVERED', at: new Date(Date.now() + due).toISOString(), done: status === 'DELIVERED' }] })
const never = new AbortController().signal, all = (s: ReadableStream<Uint8Array<ArrayBuffer>>) => new Response(s).text()
const said = (text: string) => text.split('\n\n').filter(p => p.startsWith('data: ')).map(p => JSON.parse(p.slice(6)).orders[0].status)

describe('live tracking is pushed', () => {
  test('every change is sent once, and the line closes after the last stage', async () => {
    const next = ['PLACED', 'PLACED', 'ACCEPTED', 'ACCEPTED', 'DELIVERED'], text = await all(watchOrders([at('PLACED')], async () => [at(next.shift()!)].map(o => ({ ...o, placed_at: '', timeline: [] })), never, { look: 5 }))
    expect(said(text)).toEqual(['PLACED', 'PLACED', 'ACCEPTED', 'DELIVERED']); expect(text).toContain(': still here'); expect(next).toEqual([])
  })
  test('it looks when the next stage is due, not at the next round', async () => {
    const began = Date.now(); await all(watchOrders([at('PLACED', 100)], async () => [at('DELIVERED')], never, { look: 5000 }))
    expect(Date.now() - began).toBeLessThan(1500)
  })
  test('logging out, a failing database, leaving and the time limit all close it', async () => {
    expect(said(await all(watchOrders([at('PLACED')], async () => null, never, { look: 5 })))).toEqual(['PLACED'])
    expect(said(await all(watchOrders([at('PLACED')], async () => { throw new Error('down') }, never, { look: 5 })))).toEqual(['PLACED'])
    const left = new AbortController(); setTimeout(() => left.abort(), 20); expect(said(await all(watchOrders([at('PLACED')], async () => [at('PLACED')], left.signal, { look: 5000 })))).toEqual(['PLACED'])
    let looks = 0; await all(watchOrders([at('PLACED')], async () => { looks++; return [at('PLACED')] }, never, { look: 5, longest: 40 })); expect(looks).toBeGreaterThan(0)
  })
  test('the route streams to the owner only', async () => {
    const ann = await person('Watch'), bob = await person('Other'), accept = { accept: 'text/event-stream' }
    const { id } = await order(ann), live = { path: 'api/orders/live', url: `/api/orders/live?ids=${id}`, headers: accept }
    const his = await call({ ...live, cookie: bob.cookie }); expect(his.headers.get('content-type')).toContain('json'); expect(his.json.orders).toEqual([])
    const hers = call({ ...live, cookie: ann.cookie }); await Bun.sleep(100); await rest(ann, 'POST', ['orders', id, 'cancel'], {})
    const got = await hers; expect(got.headers.get('content-type')).toContain('event-stream'); expect(said(got.text).at(-1)).toBe('CANCELLED')
  }, 30_000)
})
