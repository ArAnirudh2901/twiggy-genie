import { getDb, type Db } from './db/client'
import { assertNotBlocked, network, spend, type LimitName } from './limits'
import { OAuthError } from './oauth'
import { explain, readBody, serve } from './pipeline'

// Apps that run in a browser call these from their own site. That is safe, because no cookie is ever read here.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': '*, Authorization', 'Access-Control-Max-Age': '86400' }
export const plain = (body: object | null, status = 200, headers: Record<string, string> = {}) => new Response(body && JSON.stringify(body), { status, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'Cache-Control': 'no-store', Pragma: 'no-cache', ...CORS, ...headers } })
export const preflight = () => new Response(null, { status: 204, headers: CORS })
export const document = (body: object) => () => plain(body, 200, { 'Cache-Control': 'public, max-age=300' })

/** A busy database must never look like a refused login, because the app would then throw a good one away. */
const onError = (e: unknown) => {
  if (e instanceof OAuthError) return plain({ error: e.code, error_description: e.message }, e.code === 'invalid_client' ? 401 : 400)
  const { status, body, headers } = explain(e)
  return plain({ error: status === 429 ? 'slow_down' : status < 500 ? 'invalid_request' : status === 503 ? 'temporarily_unavailable' : 'server_error', error_description: body.message }, status, headers)
}
export const forApps = (limit: LimitName, work: (db: Db, body: string, request: Request) => Promise<Response>) => serve(async request => {
  const net = network(request); assertNotBlocked(limit, net)
  const body = new TextDecoder().decode(await readBody(request, 20_000)), db = await getDb()
  await spend(db, limit, net)
  return work(db, body, request)
}, onError)
/** Reads a form in which no field may appear twice. */
export function formOf(body: string, request: Request): (name: string) => string | undefined {
  if (!/^application\/x-www-form-urlencoded\b/i.test(request.headers.get('content-type') ?? '')) throw new OAuthError('invalid_request', 'Send the values as a form.')
  const q = new URLSearchParams(body)
  return name => { const all = q.getAll(name); if (all.length > 1) throw new OAuthError('invalid_request', `${name} was sent twice.`); return all[0] || undefined }
}
