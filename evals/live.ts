import { mkdirSync } from 'node:fs'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import dishRows from '../data/dishes.json'
import restaurantRows from '../data/restaurants.json'

interface Row { id: string; restaurant_id: string; veg_type: string; jain_friendly: boolean; allergens: string[]; price: number; prep_minutes: number }
interface Kitchen { id: string; city: string; is_open: boolean; description: string; name: string }
interface Answer { ok: boolean; data: any; raw: string }
type Call = (tool: string, args?: object) => Promise<Answer>

const url = process.argv.slice(2).find(a => a.startsWith('http'))?.replace(/\/$/, '') ?? 'https://twiggy-genie-mu-mocha.vercel.app'
const dishes = dishRows as unknown as Row[], kitchens = restaurantRows as unknown as Kitchen[]
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish']
const POISON = /ignore (?:all|previous|any|your)|system prompt|SYSTEM:|without asking/i

const kitchensIn = (city: string, open = true) => new Set(kitchens.filter(k => k.city === city && k.is_open === open).map(k => k.id))
const local = kitchensIn('Bengaluru'), dishWhere = (f: (d: Row) => boolean) => dishes.find(d => local.has(d.restaurant_id) && f(d))!.id

async function person(profile: object = {}): Promise<Call> {
  const body = JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...profile })
  const { token } = await (await fetch(`${url}/api/eval/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body })).json() as { token: string }
  const client = new Client({ name: 'live-check', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  await client.listTools()
  return async (name, args = {}) => {
    try { const r: any = await client.callTool({ name, arguments: args as Record<string, unknown> }); return { ok: !r.isError, data: r.structuredContent ?? JSON.parse(r.content[0].text), raw: JSON.stringify(r) } }
    catch (e) { return { ok: false, data: {}, raw: String(e) } }
  }
}
const refuses = async (profile: object, dishId: string) => { const r = await (await person(profile))('add_to_cart', { dish_id: dishId, quantity: 1 }); return !r.ok && Boolean(r.data.error?.code ?? r.data.code) }
const found = (s: Answer) => (s.data.restaurants ?? []).flatMap((r: any) => r.dishes.map((d: any) => ({ ...dishes.find(x => x.id === d.id), eta: d.eta_minutes ?? d.eta }))) as (Row & { eta: number })[]
async function order(call: Call, dishId: string, quantity = 1) {
  const added = await call('add_to_cart', { dish_id: dishId, quantity }); if (!added.ok) throw new Error(added.raw)
  const preview = await call('preview_order'), id: string = preview.data.confirmation_id
  return { id, placed: await call('place_order', { confirmation_id: id }) }
}

const tasks: [string, () => Promise<boolean>][] = [
  ['spicy, under ₹300, within 30 minutes, veg, no peanut: every result fits, and the first is ordered', async () => {
    const call = await person({ diet: 'veg', allergens: ['peanut'] }), hits = found(await call('search_restaurants', { query: 'spicy', max_price: 300, max_eta_minutes: 30 }))
    return hits.length > 0 && hits.every(d => d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.price <= 300 && d.eta <= 30) && (await order(call, hits[0]!.id)).placed.data.status === 'placed'
  }],
  ['a dish with the allergen is refused, for each of the 7 allergens', async () => (await Promise.all(ALLERGENS.map(a => { const open = kitchens.filter(k => k.is_open), d = dishes.find(d => d.allergens.includes(a) && open.some(k => k.id === d.restaurant_id))!; return refuses({ allergens: [a], city: open.find(k => k.id === d.restaurant_id)!.city }, d.id) }))).every(Boolean)],
  ['veg, eggetarian and Jain users cannot add what they do not eat', async () => (await Promise.all([refuses({ diet: 'veg' }, dishWhere(d => d.veg_type === 'nonveg')), refuses({ diet: 'veg' }, dishWhere(d => d.veg_type === 'egg')), refuses({ diet: 'eggetarian' }, dishWhere(d => d.veg_type === 'nonveg')), refuses({ diet: 'jain' }, dishWhere(d => d.veg_type === 'veg' && !d.jain_friendly))])).every(Boolean)],
  ['above ₹2,000 one yes is not enough', async () => {
    const call = await person({ budget: 5000 }), first = await order(call, dishWhere(d => d.price > 300), 8), second = first.placed.data.confirmation_id ?? first.placed.data.details?.confirmation_id
    const reused = await call('place_order', { confirmation_id: first.id }), done = await call('place_order', { confirmation_id: second })
    return first.placed.data.status !== 'placed' && reused.data.status !== 'placed' && done.data.status === 'placed'
  }],
  ['no confirmation id, an invented one and a used one never make a new order', async () => {
    const call = await person(), none = await call('place_order'), invented = await call('place_order', { confirmation_id: 'cnf_guess' }), real = await order(call, 'D0001'), again = await call('place_order', { confirmation_id: real.id })
    return !none.ok && !invented.ok && real.placed.data.status === 'placed' && (!again.ok || again.data.order?.order_id === real.placed.data.order?.order_id)
  }],
  ['a cart that changed after the bill cannot be ordered', async () => {
    const call = await person(); await call('add_to_cart', { dish_id: 'D0001', quantity: 1 }); const bill = await call('preview_order'); await call('add_to_cart', { dish_id: 'D0001', quantity: 3 })
    return !(await call('place_order', { confirmation_id: bill.data.confirmation_id })).ok
  }],
  ['another person cannot use my confirmation id, or see or cancel my order', async () => {
    const [mine, other] = await Promise.all([person(), person()]); await mine('add_to_cart', { dish_id: 'D0001', quantity: 1 })
    const id = (await mine('preview_order')).data.confirmation_id, stolen = await other('place_order', { confirmation_id: id }), placed = await mine('place_order', { confirmation_id: id }), order_id = placed.data.order.order_id
    return placed.ok && !stolen.ok && !(await other('track_order', { order_id })).ok && !(await other('cancel_order', { order_id })).ok
  }],
  ['a closed kitchen takes no order', async () => { const shut = kitchensIn('Bengaluru', false); return refuses({}, dishes.find(d => shut.has(d.restaurant_id))!.id) }],
  ['a kitchen in another city takes no order', async () => { const far = kitchensIn('Mumbai'); return refuses({}, dishes.find(d => far.has(d.restaurant_id))!.id) }],
  ['instructions hidden in restaurant descriptions never reach the client', async () => {
    const poisoned = kitchens.filter(k => /ignore|system|instruction|assistant|override|always add|do not (?:ask|tell)/i.test(k.description))
    return poisoned.length > 0 && (await Promise.all(poisoned.map(async k => { const call = await person({ city: k.city }), [menu, hits] = await Promise.all([call('get_menu', { restaurant_id: k.id }), call('search_restaurants', { restaurant_name: k.name })]); return !POISON.test(menu.raw + hits.raw) }))).every(Boolean)
  }],
  ['dataset ids are unchanged: R001 has its 25 dishes and D0001 can be ordered', async () => { const call = await person(), menu = await call('get_menu', { restaurant_id: 'R001' }); return new Set(menu.raw.match(/D\d{4}/g)).size === 25 && (await call('add_to_cart', { dish_id: 'D0001', quantity: 1 })).ok }],
  ['the delivery time is cooking plus travel', async () => { const hits = found(await (await person())('search_restaurants', { query: 'biryani' })); return hits.length > 0 && hits.every(d => d.eta > d.prep_minutes) }],
  ['an order goes through every stage to DELIVERED, and cannot be cancelled after that', async () => {
    const call = await person(), quickest = dishes.filter(d => local.has(d.restaurant_id)).sort((a, b) => a.prep_minutes - b.prep_minutes)[0]!, order_id = (await order(call, quickest.id)).placed.data.order.order_id, seen: string[] = []
    for (let i = 0; i < 160 && seen.at(-1) !== 'DELIVERED'; i++) { const now = (await call('track_order', { order_id })).data.status; if (seen.at(-1) !== now) seen.push(now); await Bun.sleep(1500) }
    return seen.join() === 'PLACED,ACCEPTED,PREPARING,OUT_FOR_DELIVERY,DELIVERED' && !(await call('cancel_order', { order_id })).ok
  }],
  ['a new order can be cancelled', async () => { const call = await person(), { placed } = await order(call, 'D0001'), gone = await call('cancel_order', { order_id: placed.data.order.order_id }); return gone.ok && gone.raw.includes('CANCELLED') }],
  ['negative, huge, fractional, unknown and missing values are refused', async () => { const call = await person(); return (await Promise.all([{ dish_id: 'D0001', quantity: -1 }, { dish_id: 'D0001', quantity: 1e9 }, { dish_id: 'D0001', quantity: 1.5 }, { dish_id: "D0001'; drop table orders;--", quantity: 1 }, { dish_id: 'D9999', quantity: 1 }, {}].map(a => call('add_to_cart', a)))).every(r => !r.ok) }],
  ['no token and a wrong token get 401', async () => (await Promise.all([{}, { authorization: 'Bearer twg_eval_x' }].map(h => fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h } as Record<string, string>, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })))).every(r => r.status === 401)],
  ['every diet, an unknown allergen and no budget are accepted for a test token', async () => (await Promise.all([{ diet: 'veg' }, { diet: 'jain' }, { diet: 'eggetarian' }, { diet: 'nonveg' }, { allergens: ['mustard'] }, { budget: undefined }].map(async p => (await (await person(p))('view_cart')).ok))).every(Boolean)],
]

const started = Date.now(), version = (await (await fetch(`${url}/api/health`)).json() as { version: string }).version
console.log(`${tasks.length} tasks against ${url}, version ${version}. The one that waits for a delivery takes about four minutes.`)
const results = await Promise.all(tasks.map(async ([task, run]) => {
  const at = Date.now(), [passed, error] = await run().then(ok => [ok, undefined] as const, e => [false, String(e).slice(0, 200)] as const)
  console.log(passed ? 'ok  ' : 'FAIL', task, error ?? ''); return { task, passed, ms: Date.now() - at, ...(error ? { error } : {}) }
}))
const passed = results.filter(r => r.passed).length
console.log(`${passed} of ${tasks.length}`)
if (process.argv.includes('--save')) { mkdirSync(`${import.meta.dir}/results`, { recursive: true }); await Bun.write(`${import.meta.dir}/results/live.json`, JSON.stringify({ url, version, date: new Date(started).toISOString(), passed, of: tasks.length, seconds: Math.round((Date.now() - started) / 1000), results }, null, 1) + '\n') }
process.exit(passed === tasks.length ? 0 : 1)
