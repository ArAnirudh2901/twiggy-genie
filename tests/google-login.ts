import { randomUUID } from 'node:crypto'
import { call, jar, newKey, type Key } from './browser'

/** A pretend Google. Everything on our side is the real code. */
process.env.GOOGLE_CLIENT_ID = 'client-1'; process.env.GOOGLE_CLIENT_SECRET = 'secret-1'
const real = globalThis.fetch
let answer: object = {}
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => (String(url).startsWith('https://oauth2.googleapis.com/token') ? Response.json({ id_token: `x.${Buffer.from(JSON.stringify(answer)).toString('base64url')}.y` }) : real(url, init))) as typeof fetch

export interface Who { sub: string; email: string; name: string }
export const who = (name: string): Who => ({ sub: `g-${randomUUID()}`, email: `${name}-${randomUUID().slice(0, 8)}@gmail.com`.toLowerCase(), name })
export async function start(key: Key, o: { cookie?: string; keep?: boolean; request?: string } = {}) {
  const r = await call({ path: 'api/auth/google/start', method: 'POST', key, cookie: o.cookie, body: { keep: o.keep, request: o.request } }), q = new URL(r.json.url).searchParams
  return { state: q.get('state')!, nonce: q.get('nonce')!, ticket: jar.get('twiggy_google')! }
}
export async function comeBack(key: Key, s: Awaited<ReturnType<typeof start>>, g: Who, o: { cookie?: string; ticket?: string | null; state?: string; nonce?: string } = {}) {
  answer = { iss: 'https://accounts.google.com', aud: 'client-1', exp: Math.floor(Date.now() / 1000) + 600, nonce: o.nonce ?? s.nonce, email_verified: true, ...g }
  const ticket = o.ticket === undefined ? s.ticket : o.ticket
  // A browser that follows a link cannot sign the request, so this one never carries a proof.
  const r = await call({ path: 'api/auth/google/callback', url: `/api/auth/google/callback?${new URLSearchParams({ state: o.state ?? s.state, code: 'c' })}`, key: null, cookie: o.cookie, cookies: ticket ? { twiggy_google: ticket } : {}, headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })
  return { to: r.headers.get('location')!, session: r.session, pending: jar.get('twiggy_google_new') }
}
/** Someone new, all the way through Google and the food rules. */
export async function googlePerson(name: string, more: object = {}, key = newKey()) {
  const g = who(name), back = await comeBack(key, await start(key), g)
  const r = await call({ path: 'api/auth/google', method: 'POST', key, cookies: { twiggy_google_new: back.pending! }, body: { diet: 'nonveg', allergens: [], city: 'Bengaluru', ...more } })
  if (!r.session) throw new Error(`google sign-up failed: ${r.text}`)
  return { ...g, key, cookie: r.session, chat: r.json.chat.id as string }
}
