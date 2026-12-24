import { jsonSchema, tool, type ToolSet } from 'ai'
import type { OptionCard } from '@/domain/events'
import { getDish, getRestaurant } from '@/domain/catalog'
import { bundlePrice } from '@/domain/offers'
import { serveMcp } from '../mcp/handler'

type Json = Record<string, any>
export interface ToolOutcome { ok: boolean; data: Json; error: { code: string; message: string; total?: number; max_total?: number } | null }
let rpcId = 0
/** Genie is an ordinary MCP client: same endpoint handler, same bearer auth, same schemas, but without a network hop. */
async function rpc(token: string, method: string, params: Json, chat?: string | null): Promise<Json> {
  const res = await serveMcp(new Request('http://twiggy.internal/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) }), chat ?? null)
  const text = await res.text(), body = JSON.parse(text.trimStart().startsWith('{') ? text : text.split(/^data: ?/m).at(-1)!)
  if (body.error) throw new Error(`mcp ${method}: ${body.error.message}`)
  return body.result
}
export async function callTool(token: string, name: string, args: Json = {}, chat?: string | null): Promise<ToolOutcome> {
  const r = await rpc(token, 'tools/call', { name, arguments: args }, chat), text = r.content?.[0]?.text ?? '{}'
  let parsed: Json = {}
  try { parsed = JSON.parse(text) } catch { parsed = { error: { code: 'INVALID_INPUT', message: text.slice(0, 300) } } }
  return r.isError ? { ok: false, data: {}, error: parsed.error ?? { code: 'INVALID_INPUT', message: text.slice(0, 300) } } : { ok: true, data: r.structuredContent ?? parsed, error: null }
}
/** The model's whole world. It has no tool that previews, places or cancels an order. */
const ALLOWED = ['search_restaurants', 'get_menu', 'add_to_cart', 'track_order'] as const
const HIDDEN_ARGS: Record<string, string[]> = { add_to_cart: ['max_total', 'avoid_allergens'] }
let cached: Promise<ToolSet> | undefined
export const modelTools = (token: string) => (cached ??= rpc(token, 'tools/list', {}).then(({ tools }) => Object.fromEntries((tools as Json[]).filter(t => (ALLOWED as readonly string[]).includes(t.name)).map(t => {
  const { $schema: _s, ...schema } = structuredClone(t.inputSchema) as Json
  for (const k of HIDDEN_ARGS[t.name] ?? []) delete schema.properties[k]
  return [t.name, tool({ description: t.description, inputSchema: jsonSchema(schema) })]
})) as ToolSet).catch(e => { cached = undefined; throw e }))

export const card = (dishId: string, eta?: number): OptionCard | null => { const d = getDish(dishId), r = d && getRestaurant(d.restaurantId); return d && r ? { dish_id: d.id, name: d.name, price: d.price, restaurant: r.name, restaurant_id: r.id, veg_type: d.vegType, spice_level: d.spiceLevel, eta_minutes: eta ?? d.prepMinutes, rating: d.rating, allergens: d.allergens, bundle: bundlePrice(d) } : null }
const row = (d: Json, from = '') => `${d.id} ${d.name}${from && ` from ${from}`} | ₹${d.price} | ${d.veg_type}${d.jain_friendly ? ' jain' : ''} | spice ${d.spice_level} | ${d.eta_minutes} min | ${d.rating}★`
/** Compact text for the model: fewer tokens than JSON, and no text written by a restaurant except its name. */
export function forModel(name: string, o: ToolOutcome): string {
  if (!o.ok) return `REFUSED ${o.error!.code}: ${o.error!.message}`
  if (name === 'search_restaurants') return [o.data.message, o.data.did_you_mean?.length ? `did_you_mean: ${o.data.did_you_mean.join('; ')}` : '', ...o.data.restaurants.slice(0, o.data.exact_match ? 5 : 4).map((r: Json) => `${r.id} ${r.name} (${r.cuisine}, ${r.rating}★)\n${r.dishes.slice(0, o.data.exact_match ? 4 : 2).map((d: Json) => `  ${row(d, r.name)}`).join('\n')}`)].filter(Boolean).join('\n')
  if (name === 'get_menu') return `${o.data.restaurant.name}${o.data.can_order ? '' : ' (cannot take orders)'}\n${o.data.dishes.filter((d: Json) => d.ok_for_user).map((d: Json) => row(d)).join('\n') || 'Nothing on this menu fits the user.'}`
  if (name === 'track_order') return `Order ${o.data.order_id} from ${o.data.restaurant.name}: ${o.data.status}, total ₹${o.data.total}`
  return `OK cart total ₹${o.data.total}`
}
export function cardsFrom(name: string, o: ToolOutcome): OptionCard[] {
  if (!o.ok) return []
  if (name === 'search_restaurants') { const rs = o.data.restaurants as Json[]; return [0, 1, 2, 3].flatMap(i => rs.map(r => r.dishes[i]).filter(Boolean)).map(d => card(d.id, d.eta_minutes)!) }
  return name === 'get_menu' ? o.data.dishes.filter((d: Json) => d.ok_for_user).map((d: Json) => card(d.id, d.eta_minutes)!) : []
}
