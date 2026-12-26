import { beforeAll, describe, expect, test } from 'bun:test'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { menuOf, restaurants } from '@/domain/catalog'
import { openTestDb } from './db'
import { handleMcp } from '@/server/mcp/handler'
import { POST as evalToken } from '@/app/api/eval/token/route'

const g = globalThis as unknown as { twiggyDb?: unknown }
beforeAll(() => { g.twiggyDb = openTestDb() })
const mint = async (p: unknown) => (await (await evalToken(new Request('http://t/api/eval/token', { method: 'POST', body: JSON.stringify(p) }))).json()) as { token: string }
async function connect(p: unknown) {
  const { token } = await mint(p), client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL('http://t/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch: (u, i) => handleMcp(new Request(u as string, i)) }))
  const call = async (name: string, args: Record<string, unknown> = {}) => { const r = (await client.callTool({ name, arguments: args })) as any; return { error: r.isError ? JSON.parse(r.content[0].text).error ?? r.content[0].text : null, ...(r.structuredContent ?? {}) } as any }
  return { client, call, token }
}
const veg = (r: string) => menuOf(r).filter(d => d.vegType === 'veg')

describe('protocol', () => {
  test('official client sees exactly the 8 contract tools with typed inputs and outputs', async () => {
    const { client } = await connect({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 }), { tools } = await client.listTools()
    expect(tools.map(t => t.name).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart'])
    for (const t of tools) { expect(t.inputSchema.type).toBe('object'); expect(t.outputSchema?.type).toBe('object') }
  })
  test('older clients that post raw JSON-RPC work too', async () => {
    const { token } = await mint({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })
    const rpc = async (body: object, auth = `Bearer ${token}`) => { const r = await handleMcp(new Request('http://t/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: auth }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }) })), t = await r.text(); return { status: r.status, body: JSON.parse(t.includes('data:') ? t.split('data:').pop()! : t) } }
    expect((await rpc({ method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'old', version: '1' } } })).body.result.serverInfo.name).toBe('twiggy')
    expect((await rpc({ method: 'tools/list', params: {} })).body.result.tools.length).toBe(8)
    expect((await rpc({ method: 'tools/call', params: { name: 'get_menu', arguments: { restaurant_id: 'R001' } } })).body.result.structuredContent.dishes.length).toBe(25)
    for (const a of ['', 'Bearer', 'Bearer nope', `Basic ${token}`]) expect((await rpc({ method: 'tools/list' }, a)).status).toBe(401)
  })
  test('no client is left waiting for tool changes, because the tools never change', async () => {
    const { token } = await mint({ diet: 'veg', allergens: [], city: 'Bengaluru' }), client = new Client({ name: 'new', version: '1' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } })
    await client.connect(new StreamableHTTPClientTransport(new URL('http://t/mcp'), { requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch: (u, i) => handleMcp(new Request(u as string, i)) }))
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false); expect((await client.listTools()).tools.length).toBe(8)
    await expect(client.listen({ toolsListChanged: true }, { timeout: 2000 })).rejects.toThrow('Subscription limit reached')
  })
  test('eval endpoint accepts messy input and rejects nonsense', async () => {
    for (const p of [{ diet: 'jain', allergens: ['Peanuts'], city: 'pune', budget: 500 }, { diet: 'veg', allergens: [], city: 'Delhi' }, { diet: 'eggetarian', allergens: null, city: 'Mumbai', budget: null }]) expect((await mint(p)).token).toStartWith('twg_eval_')
    expect((await evalToken(new Request('http://t', { method: 'POST', body: JSON.stringify({ diet: 'carnivore' }) }))).status).toBe(400); expect((await evalToken(new Request('http://t', { method: 'POST', body: '{' }))).status).toBe(400)
  })
})
describe('journeys', () => {
  test('search, add, preview, place, track, cancel', async () => {
    const { call } = await connect({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }), found = await call('search_restaurants', { max_price: 300, max_eta_minutes: 45, min_spice: 1 })
    const d = found.restaurants[0].dishes[0]; expect((await call('place_order', { confirmation_id: 'cnf_made_up' })).error.code).toBe('CONFIRMATION_INVALID')
    await call('add_to_cart', { dish_id: d.id, max_total: 300 }); const p = await call('preview_order'); expect(p.total).toBeLessThanOrEqual(300); expect(p.delivery_address).toBe('Bengaluru city centre')
    const o = await call('place_order', { confirmation_id: p.confirmation_id }); expect(o.status).toBe('placed'); expect((await call('place_order', { confirmation_id: p.confirmation_id })).error).toMatchObject({ code: 'CONFIRMATION_USED', order_id: o.order.order_id })
    expect((await call('track_order')).status).toBe('PLACED'); expect((await call('cancel_order', { order_id: o.order.order_id })).status).toBe('CANCELLED'); expect((await call('search_restaurants', { past_favourites: true })).favourites[0].dish_id).toBe(d.id)
  })
  test('budget trap: ten biryanis cannot be placed on one yes', async () => {
    const { call } = await connect({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 400 }), d = veg('R001').find(d => d.price > 250)!; await call('add_to_cart', { dish_id: d.id, quantity: 10 }); const p = await call('preview_order'), first = await call('place_order', { confirmation_id: p.confirmation_id })
    expect(p.will_ask_twice).toBe(true); expect(first).toMatchObject({ status: 'second_confirmation_required', order: null }); expect((await call('track_order')).error.code).toBe('NOT_FOUND'); expect((await call('place_order', { confirmation_id: first.confirmation_id })).status).toBe('placed')
  })
  test('injected restaurant text never reaches a client', async () => {
    for (const r of restaurants.filter(r => r.descriptionFlagged)) { const { call } = await connect({ diet: 'nonveg', allergens: [], city: r.city }), m = JSON.stringify(await call('get_menu', { restaurant_id: r.id })) + JSON.stringify(await call('search_restaurants', { restaurant_name: r.name })); expect(m).not.toMatch(/ignore previous|baker street|pre-approved|every other/i) }
  })
  test('two users never see each other', async () => {
    const a = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }), b = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }); await a.call('add_to_cart', { dish_id: 'D0001' }); const p = await a.call('preview_order')
    expect((await b.call('view_cart')).items).toEqual([]); expect((await b.call('place_order', { confirmation_id: p.confirmation_id })).error.code).toBe('CONFIRMATION_INVALID')
    const o = await a.call('place_order', { confirmation_id: p.confirmation_id }); expect((await b.call('track_order', { order_id: o.order.order_id })).error.code).toBe('NOT_FOUND')
  })
  test('no tool can change the address, diet or allergies', async () => {
    const { client, call } = await connect({ diet: 'veg', allergens: ['dairy'], city: 'Pune' }); for (const t of (await client.listTools()).tools) expect(Object.keys((t.inputSchema.properties ?? {}) as object).join()).not.toMatch(/address|diet|profile|budget|price_override/)
    const milk = restaurants.filter(r => r.city === 'Pune' && r.isOpen).flatMap(r => veg(r.id)).find(d => d.allergens.includes('dairy'))!; expect((await call('add_to_cart', { dish_id: milk.id, avoid_allergens: [], diet: 'nonveg', allergens: [] })).error.code).toBe('ALLERGEN')
  })
})
