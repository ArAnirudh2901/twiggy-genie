import { cookies, headers } from 'next/headers'
import { z } from 'zod'
import { admit, authenticate, type Session, type TokenKind, type User } from './auth'
import { getDb, type Db } from './db/client'
import { AppError } from './errors'
import { assertNotBlocked, network, spend, type LimitName, type Quota } from './limits'
import { log } from './log'
import { assertOwnPage, assertSameOrigin, serve, withQuota } from './pipeline'
import { resume } from './screen'

export const COOKIE = 'twiggy_session'
/** Names the chat, and so the cart, that a page is working on. It counts only if the chat belongs to the caller. */
const CHAT = 'x-twiggy-chat'
export const chatFrom = (h: Headers) => { const id = h.get(CHAT); if (id && !z.uuid().safeParse(id).success) throw new AppError('CHAT_GONE', 'That chat has closed. Start a new one.'); return id }
export const setSession = async (token: string) => { (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 86_400 }) }

/** Logs the browser in and answers with the first screen. If only the screen fails, the login still counts and the page loads it by itself. */
export async function enter(db: Db, token: string, status = 200): Promise<Response> {
  await setSession(token)
  const session = await authenticate(db, token)
  const first = session && (await resume(db, session).catch(e => { log('warn', 'first screen failed', {}, e); return null }))
  return Response.json({ ok: true, ...first }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export interface SignedIn { db: Db; session: Session; token: string }
const login = () => new AppError('UNAUTHORISED', 'Please log in.')
/** Signs in and counts the request against `limit`, in one trip to the database. */
export async function checkToken(token: string, limit: LimitName, chat: string | null, kinds?: readonly TokenKind[]): Promise<SignedIn & { quota: Quota }> {
  const db = await getDb(), found = await admit(db, token, limit, kinds, chat)
  if (!found) throw login()
  return { db, token, ...found }
}
const cookieToken = async () => (await cookies()).get(COOKIE)?.value ?? ''
export const requireSession = async (limit: LimitName, chat?: string) => { const h = await headers(); assertOwnPage(h); return checkToken(await cookieToken(), limit, chat ?? chatFrom(h), ['session']) }
/** The guest this browser is ordering as, if there is one. */
export async function guestHere(db: Db): Promise<User | null> { const s = await authenticate(db, await cookieToken(), ['session']); return s && !s.user.email ? s.user : null }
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
  const who = await requireSession(limit)
  return withQuota(await work({ ...who, request, params }), who.quota)
})
