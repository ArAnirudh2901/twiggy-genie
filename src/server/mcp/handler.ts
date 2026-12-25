import { createMcpHandler } from '@modelcontextprotocol/server'
import { waitUntil } from '@vercel/functions'
import { admit, authenticate, MCP_TOKENS, touch, type Session } from '../auth'
import { getDb, type Db } from '../db/client'
import type { LimitName } from '../limits'
import { log } from '../log'
import { RESOURCE_META, SCOPE } from '../oauth'
import { explain, serve, withQuota } from '../pipeline'
import { buildServer } from './server'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': '*, Authorization', 'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, Retry-After, RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset, X-Request-Id', 'Access-Control-Max-Age': '86400' }
const refuse = (status: number, message: string, headers: Record<string, string> = {}, data?: unknown) => Response.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message, ...(data === undefined ? {} : { data }) } }, { status, headers: { 'Cache-Control': 'no-store', ...CORS, ...headers } })

const mcp = createMcpHandler(({ authInfo }) => { const x = authInfo!.extra as { db: Db; session: Session }; return buildServer(x.db, x.session) }, { onerror: e => log('warn', 'mcp', {}, e) })

/** The library turns away anyone who does not name both formats. Simple agents name one or none, so they get the answer as plain JSON. */
const BOTH = 'application/json, text/event-stream'
async function plainAnswer(request: Request, authInfo: Parameters<typeof mcp.fetch>[1]): Promise<Response> {
  const accept = request.headers.get('accept') ?? ''
  if (request.method !== 'POST' || (accept.includes('text/event-stream') && accept.includes('application/json'))) return mcp.fetch(request, authInfo)
  const headers = new Headers(request.headers); headers.set('accept', BOTH)
  const res = await mcp.fetch(new Request(request, { headers }), authInfo)
  if (accept.includes('text/event-stream') || !res.headers.get('content-type')?.includes('text/event-stream')) return res
  const last = (await res.text()).split(/\r?\n\r?\n/).map(e => e.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')).filter(Boolean).at(-1), out = new Headers(res.headers)
  out.set('content-type', 'application/json')
  return new Response(last ?? '', { status: res.status, headers: out })
}
/** Tells an app where to send the person to sign in. */
const ASK = `Bearer resource_metadata="${RESOURCE_META}", scope="${SCOPE}"`
async function answer(request: Request, chat: string | null, limit?: LimitName): Promise<Response> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return refuse(401, 'Sign in to Twiggy, or send a token as "Authorization: Bearer <token>".', { 'WWW-Authenticate': ASK })
  const db = await getDb(), { session, quota } = limit ? ((await admit(db, token, limit, MCP_TOKENS, chat)) ?? { session: null, quota: null }) : { session: await authenticate(db, token, undefined, undefined, chat), quota: null }
  if (!session) return refuse(401, 'This token is not valid or has expired.', { 'WWW-Authenticate': `${ASK}, error="invalid_token"` })
  if (limit) waitUntil(touch(db, token, session))
  const res = await plainAnswer(request, { authInfo: { token, clientId: session.user.id, scopes: [SCOPE], expiresAt: Math.floor(session.expiresAt.getTime() / 1000), extra: { db, session } } })
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v)
  const out = new Response(res.body, { status: res.status, headers })
  return quota ? withQuota(out, quota) : out
}
/** Bearer tokens only. Cookies are ignored here, so a web page can never ride on a login. Outside clients always get the main cart. */
export const handleMcp = serve(
  async request => (request.method === 'OPTIONS' ? new Response(null, { status: 204, headers: CORS }) : answer(request, null, 'mcp')),
  e => { const { status, body, headers } = explain(e); return refuse(status, body.message, headers, body) },
)
/** Genie comes in here, because only our own code may name a chat. Its limit was already counted for the whole message. */
export const serveMcp = (request: Request, chat: string | null) => answer(request, chat)
