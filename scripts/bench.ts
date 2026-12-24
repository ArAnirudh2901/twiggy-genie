import { restaurants } from '@/domain/catalog'
import { CITY_CENTRES } from '@/domain/geo'
import { search } from '@/domain/search'
import { openLocalDb } from '@/server/db/client'
import { handleMcp } from '@/server/mcp/handler'
import { createEvalUser, evalProfile } from '@/server/auth'

const db = await openLocalDb(); (globalThis as any).twiggyDb = Promise.resolve(db)
const { token } = await createEvalUser(db, evalProfile.parse({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 }))
const call = async (name: string, args = {}) => (await handleMcp(new Request('http://t/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }))).text()
const minute = Date.now; let skew = 0; Date.now = () => minute() + skew
async function measure(label: string, limit: number, f: () => unknown, n = 300) {
  for (let i = 0; i < 40; i++) await f()
  const t: number[] = []; for (let i = 0; i < n; i++) { if (i % 100 === 0) skew += 60_000; const a = performance.now(); await f(); t.push(performance.now() - a) }
  t.sort((a, b) => a - b); const p = (q: number) => t[Math.floor(n * q)]!; const good = p(0.95) <= limit
  console.log(`${good ? 'PASS' : 'FAIL'}  ${label.padEnd(26)} p50 ${p(0.5).toFixed(2)} ms   p95 ${p(0.95).toFixed(2)} ms   target ${limit} ms`); if (!good) process.exitCode = 1
}
const eater = { city: 'Bengaluru' as const, diet: 'veg' as const, allergens: ['peanut'], location: CITY_CENTRES.Bengaluru }
await measure('dish search (memory)', 5, () => search(eater, { query: 'spicy panner biriyani', maxPrice: 300, maxEtaMinutes: 40 }), 1000)
await measure('mcp search_restaurants', 50, () => call('search_restaurants', { query: 'paneer', max_price: 300 }))
await measure('mcp get_menu', 50, () => call('get_menu', { restaurant_id: restaurants[0]!.id }))
await measure('mcp add_to_cart', 50, () => call('add_to_cart', { dish_id: 'D0001', mode: 'set', quantity: 1 }))
await measure('mcp preview_order', 50, () => call('preview_order'))
