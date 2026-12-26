import { waitUntil } from '@vercel/functions'
import { cookies } from 'next/headers'
import { z } from 'zod'
import { admit, assertMember, authenticate, bindDevice, isGuest, touch, type Device, type Session, type TokenKind, type User } from './auth'
import { getDb, type Db } from './db/client'
import { provenKey } from './device'
import { AppError } from './errors'
import { assertNotBlocked, network, spend, type LimitName, type Quota } from './limits'
import { log } from './log'
import { assertOwnPage, assertSameOrigin, serve, withQuota } from './pipeline'
import { resume } from './screen'

const live = process.env.NODE_ENV === 'production'
export const COOKIE = live ? '__Host-twiggy_session' : 'twiggy_session'
const jarOptions = { httpOnly: true, sameSite: 'lax', secure: live, path: '/' } as const
const CHAT = 'x-twiggy-chat'
export const chatFrom = (h: Headers) => { const id = h.get(CHAT); if (id && !z.uuid().safeParse(id).success) throw new AppError('CHAT_GONE', 'That chat has closed. Start a new one.'); return id }
// Without maxAge the browser drops the cookie when it closes, so the next person at that browser does not find a guest's chat.
export async function setSession(db: Db, token: string, device: Device, guest = false) { await bindDevice(db, token, device); (await cookies()).set(COOKIE, token, { ...jarOptions, ...(guest ? {} : { maxAge: 30 * 86_400 }) }) }
export const clearSession = async () => { (await cookies()).set(COOKIE, '', { ...jarOptions, maxAge: 0 }) }
export const cookieToken = async () => (await cookies()).get(COOKIE)?.value ?? ''

export async function enter(db: Db, token: string, device: Device, status = 200, more: object = {}): Promise<Response> {
  const session = await authenticate(db, token)
  await setSession(db, token, device, !!session && isGuest(session.user))
  const first = session && (await resume(db, session).catch(e => { log('warn', 'first screen failed', {}, e); return null }))
  return Response.json({ ok: true, ...first, ...more }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export interface SignedIn { db: Db; session: Session; token: string }
const login = () => new AppError('UNAUTHORISED', 'Please log in.')
export async function checkToken(token: string, limit: LimitName, chat: string | null, kinds: readonly TokenKind[], key: string | null): Promise<SignedIn & { quota: Quota }> {
  const db = await getDb(), found = await admit(db, token, limit, kinds, chat, undefined, key)
  if (!found) throw login()
  waitUntil(touch(db, token, found.session))
  return { db, token, ...found }
}
export const requireSession = async (request: Request, limit: LimitName, chat?: string) => { assertOwnPage(request.headers); return checkToken(await cookieToken(), limit, chat ?? chatFrom(request.headers), ['session'], provenKey(request)) }
export async function guestHere(db: Db, key: string): Promise<User | null> { const s = await authenticate(db, await cookieToken(), ['session'], undefined, null, key); return s && !s.user.email ? s.user : null }
export async function refresh({ db, token }: SignedIn, chat: string): Promise<Session> { const s = await authenticate(db, token, ['session'], undefined, chat); if (!s) throw login(); return s }

export const originOf = (r: Request) => `${r.headers.get('x-forwarded-proto')?.split(',')[0] ?? new URL(r.url).protocol.slice(0, -1)}://${r.headers.get('x-forwarded-host') ?? r.headers.get('host')}`
export const open = <P = object>(limit: LimitName, work: (c: { request: Request; params: P; db: Db; net: string }) => Promise<Response>, onError?: (e: unknown) => Response) => serve<P>(async (request, params) => {
  assertSameOrigin(request)
  const net = network(request); assertNotBlocked(limit, net)
  const db = await getDb(), quota = await spend(db, limit, net)
  return withQuota(await work({ request, params, db, net }), quota)
}, onError)
export const signedIn = <P = object>(limit: LimitName, work: (c: SignedIn & { request: Request; params: P }) => Promise<Response>) => serve<P>(async (request, params) => {
  assertSameOrigin(request)
  const who = await requireSession(request, limit)
  return withQuota(await work({ ...who, request, params }), who.quota)
})
export const members = <P = object>(limit: LimitName, work: Parameters<typeof signedIn<P>>[1]) => signedIn<P>(limit, c => { assertMember(c.session.user); return work(c) })
