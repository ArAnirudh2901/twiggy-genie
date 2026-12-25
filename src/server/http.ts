import { waitUntil } from '@vercel/functions'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { admit, authenticate, bindDevice, touch, type Device, type Session, type TokenKind, type User } from './auth'
import { getDb, type Db } from './db/client'
import { provenKey } from './device'
import { AppError } from './errors'
import { assertNotBlocked, network, spend, type LimitName, type Quota } from './limits'
import { log } from './log'
import { assertOwnPage, assertSameOrigin, serve, withQuota } from './pipeline'
import { resume } from './screen'

const live = process.env.NODE_ENV === 'production'
/** The prefix makes browsers refuse this cookie from any other host, so nobody can plant a login of their own here. */
export const COOKIE = live ? '__Host-twiggy_session' : 'twiggy_session'
const jarOptions = { httpOnly: true, sameSite: 'lax', secure: live, path: '/' } as const
/** Names the chat, and so the cart, that a page is working on. It counts only if the chat belongs to the caller. */
const CHAT = 'x-twiggy-chat'
export const chatFrom = (h: Headers) => { const id = h.get(CHAT); if (id && !z.uuid().safeParse(id).success) throw new AppError('CHAT_GONE', 'That chat has closed. Start a new one.'); return id }
/** Ties the login to this browser first, so a cookie never travels before it is worthless elsewhere. */
export async function setSession(db: Db, token: string, device: Device) { await bindDevice(db, token, device); (await cookies()).set(COOKIE, token, { ...jarOptions, maxAge: 30 * 86_400 }) }
export const clearSession = async () => { (await cookies()).set(COOKIE, '', { ...jarOptions, maxAge: 0 }) }
export const cookieToken = async () => (await cookies()).get(COOKIE)?.value ?? ''

/** Logs the browser in and answers with the first screen. If only the screen fails, the login still counts and the page loads it by itself. */
export async function enter(db: Db, token: string, device: Device, status = 200): Promise<Response> {
  await setSession(db, token, device)
  const session = await authenticate(db, token)
  const first = session && (await resume(db, session).catch(e => { log('warn', 'first screen failed', {}, e); return null }))
  return Response.json({ ok: true, ...first }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export interface SignedIn { db: Db; session: Session; token: string }
const login = () => new AppError('UNAUTHORISED', 'Please log in.')
/** Signs in and counts the request against `limit`, in one trip to the database. `key` is the browser key that signed the call, and a cookie login is refused without the right one. */
export async function checkToken(token: string, limit: LimitName, chat: string | null, kinds: readonly TokenKind[], key: string | null): Promise<SignedIn & { quota: Quota }> {
  const db = await getDb(), found = await admit(db, token, limit, kinds, chat, undefined, key)
  if (!found) throw login()
  waitUntil(touch(db, token, found.session))
  return { db, token, ...found }
}
export const requireSession = async (request: Request, limit: LimitName, chat?: string) => { assertOwnPage(request.headers); return checkToken(await cookieToken(), limit, chat ?? chatFrom(request.headers), ['session'], provenKey(request)) }
/** The guest this browser is ordering as, if there is one. */
export async function guestHere(db: Db, key: string): Promise<User | null> { const s = await authenticate(db, await cookieToken(), ['session'], undefined, null, key); return s && !s.user.email ? s.user : null }
/** The same person again with the newest cart, for work that was already counted. */
export async function refresh({ db, token }: SignedIn, chat: string): Promise<Session> { const s = await authenticate(db, token, ['session'], undefined, chat); if (!s) throw login(); return s }

/** The address the browser sees, which a proxy in front of the app may hide from `request.url`. */
export const originOf = (r: Request) => `${r.headers.get('x-forwarded-proto')?.split(',')[0] ?? new URL(r.url).protocol.slice(0, -1)}://${r.headers.get('x-forwarded-host') ?? r.headers.get('host')}`
/** A route that needs no login. Its limit counts the caller's network. */
export const open = <P = object>(limit: LimitName, work: (c: { request: Request; params: P; db: Db; net: string }) => Promise<Response>, onError?: (e: unknown) => Response) => serve<P>(async (request, params) => {
  assertSameOrigin(request)
  const net = network(request); assertNotBlocked(limit, net)
  const db = await getDb(), quota = await spend(db, limit, net)
  return withQuota(await work({ request, params, db, net }), quota)
}, onError)
/** A route for a logged-in person. Its limit counts that person, on every device and server together. */
export const signedIn = <P = object>(limit: LimitName, work: (c: SignedIn & { request: Request; params: P }) => Promise<Response>) => serve<P>(async (request, params) => {
  assertSameOrigin(request)
  const who = await requireSession(request, limit)
  return withQuota(await work({ ...who, request, params }), who.quota)
})
