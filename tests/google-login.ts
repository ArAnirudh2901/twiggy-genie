import { randomUUID } from 'node:crypto'
import { call, jar, newKey, type Key } from './browser'

/** A pretend Google. Everything on our side is the real code. */
process.env.GOOGLE_CLIENT_ID = 'client-1'; process.env.GOOGLE_CLIENT_SECRET = 'secret-1'
const real = globalThis.fetch
/** What each one-time code stands for. As at the real Google, a code works once. */
const codes = new Map<string, object>()
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (!String(url).startsWith('https://oauth2.googleapis.com/token')) return real(url, init)
  const code = (init!.body as URLSearchParams).get('code')!, claims = codes.get(code); codes.delete(code)
  return claims ? Response.json({ id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y` }) : Response.json({ error: 'invalid_grant' }, { status: 400 })
}) as typeof fetch

export interface Who { sub: string; email: string; name: string }
export const who = (name: string): Who => ({ sub: `g-${randomUUID()}`, email: `${name}-${randomUUID().slice(0, 8)}@gmail.com`.toLowerCase(), name })
export async function start(key: Key, o: { cookie?: string; keep?: boolean; request?: string } = {}) {
  const r = await call({ path: 'api/auth/google/start', method: 'POST', key, cookie: o.cookie, body: { keep: o.keep, request: o.request } }), q = new URL(r.json.url).searchParams
  return { state: q.get('state')!, nonce: q.get('nonce')!, cookies: jar.size }
}
/** An app that waits for the person's answer. Gives the id of its request. */
export async function appWaiting() {
  const back = 'https://claude.ai/api/mcp/auth_callback', { client_id } = (await call({ path: 'oauth/register', method: 'POST', key: null, body: { client_name: 'Test app', redirect_uris: [back] } })).json
  const r = await call({ path: 'oauth/authorize', key: null, url: `/oauth/authorize?${new URLSearchParams({ client_id, redirect_uri: back, response_type: 'code', code_challenge: 'c'.repeat(43), code_challenge_method: 'S256' })}` })
  return new URL(r.headers.get('location')!, 'http://localhost:3000').searchParams.get('request')!
}
/** Google sends the browser back. A browser that follows a link cannot sign, so this step carries no proof and logs nobody in. */
export async function land(s: { state: string; nonce: string }, g: Who, o: { state?: string; nonce?: string } = {}) {
  const code = randomUUID(); codes.set(code, { iss: 'https://accounts.google.com', aud: 'client-1', exp: Math.floor(Date.now() / 1000) + 600, nonce: o.nonce ?? s.nonce, email_verified: true, ...g })
  const r = await call({ path: 'api/auth/google/callback', url: `/api/auth/google/callback?${new URLSearchParams({ state: o.state ?? s.state, code })}`, key: null, headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })
  return { to: r.headers.get('location')!, cookies: jar.size }
}
/** The page that was landed on signs what stands after the #, as fromGoogle in src/ui/api.ts does. */
export async function finish(key: Key | null, to: string, cookie?: string) {
  const [page, brought] = to.split('#') as [string, string?]
  if (!brought) return { to: page, session: undefined, pending: undefined, status: 0 }
  const r = await call({ path: 'api/auth/google/finish', method: 'POST', key, cookie, body: Object.fromEntries(new URLSearchParams(brought)) })
  return { to: page.replace('google=finish', `google=${r.json.how ?? 'failed'}`), session: r.session, pending: jar.get('twiggy_google_new'), status: r.status }
}
export const comeBack = async (key: Key, s: Awaited<ReturnType<typeof start>>, g: Who, o: { cookie?: string; state?: string; nonce?: string } = {}) => finish(key, (await land(s, g, o)).to, o.cookie)
/** Someone new, all the way through Google and the food rules. */
export async function googlePerson(name: string, more: object = {}, key = newKey()) {
  const g = who(name), back = await comeBack(key, await start(key), g)
  const r = await call({ path: 'api/auth/google', method: 'POST', key, cookies: { twiggy_google_new: back.pending! }, body: { diet: 'nonveg', allergens: [], city: 'Bengaluru', ...more } })
  if (!r.session) throw new Error(`google sign-up failed: ${r.text}`)
  return { ...g, key, cookie: r.session, chat: r.json.chat.id as string }
}
