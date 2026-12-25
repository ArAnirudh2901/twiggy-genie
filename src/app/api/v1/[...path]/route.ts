import { callTool } from '@/server/agent/tools'
import { APP_TOKENS } from '@/server/auth'
import { AppError } from '@/server/errors'
import { provenKey } from '@/server/device'
import { chatFrom, checkToken, cookieToken } from '@/server/http'
import { assertOwnPage, assertSameOrigin, readObject, refuse, serve, withQuota } from '@/server/pipeline'

type Args = Record<string, unknown>
const num = (v: string | null) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined), flag = (v: string | null) => (v === null ? undefined : v === 'true')
/** Plain REST over the same commerce core. Each route maps to one tool, so rules and validation exist once. */
function match(method: string, path: string[], q: URLSearchParams, body: Args): [string, Args] | null {
  const [a, b, c] = path, key = `${method} ${a}${b ? '/:id' : ''}${c ? `/${c}` : ''}`
  switch (key) {
    case 'GET restaurants': return ['search_restaurants', { query: q.get('query') ?? undefined, restaurant_name: q.get('name') ?? undefined, cuisine: q.get('cuisine') ?? undefined, course: q.get('course') ?? undefined, veg_only: flag(q.get('veg')), kitchen: q.get('kitchen') ?? undefined, max_price: num(q.get('max_price')), min_rating: num(q.get('min_rating')), max_eta_minutes: num(q.get('max_eta')), min_spice: num(q.get('min_spice')), max_spice: num(q.get('max_spice')), limit: num(q.get('limit')) }]
    case 'GET restaurants/:id/menu': return ['get_menu', { restaurant_id: b }]
    case 'GET cart': return ['view_cart', {}]
    case 'POST cart': return ['add_to_cart', body]
    case 'POST orders/:id': return b === 'preview' ? ['preview_order', body] : null
    case 'POST orders': return ['place_order', body]
    case 'GET orders/:id': return ['track_order', b === 'latest' ? {} : { order_id: b }]
    case 'POST orders/:id/cancel': return ['cancel_order', { order_id: b }]
    default: return null
  }
}
const handle = serve<{ path: string[] }>(async (request, { path }) => {
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1], chat = chatFrom(request.headers), token = bearer ?? (await cookieToken())
    if (!bearer) { assertSameOrigin(request); assertOwnPage(request.headers) }
    const { quota } = await checkToken(token, 'mcp', chat, bearer ? APP_TOKENS : ['session'], bearer ? null : provenKey(request))
    const hit = match(request.method, path, new URL(request.url).searchParams, request.method === 'POST' ? await readObject(request) : {})
    if (!hit) throw new AppError('NOT_FOUND', 'No such endpoint. See the README for the list.')
    const o = await callTool(token, hit[0], JSON.parse(JSON.stringify(hit[1])), chat)
    return withQuota(o.ok ? Response.json(o.data, { headers: { 'Cache-Control': 'no-store' } }) : refuse(o.error!, o.error!.code === 'NOT_FOUND' ? 404 : o.error!.code === 'INVALID_INPUT' ? 400 : 422), quota)
})
export { handle as GET, handle as POST }
