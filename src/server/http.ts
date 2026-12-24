import { cookies, headers } from 'next/headers'
import { z } from 'zod'
import { authenticate, type Session } from './auth'
import { getDb, type Db } from './db/client'
import { AppError } from './errors'
import { assertNotBlocked, network, spend, type LimitName } from './limits'
import { assertSameOrigin, serve, withQuota } from './pipeline'

export const COOKIE = 'twiggy_session'
/** Names the chat, and so the cart, that a page is working on. It counts only if the chat belongs to the caller. */
const CHAT = 'x-twiggy-chat'
export const chatFrom = (h: Headers) => { const id = h.get(CHAT); if (id && !z.uuid().safeParse(id).success) throw new AppError('CHAT_GONE', 'That chat has closed. Start a new one.'); return id }
export const setSession = async (token: string) => { (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 86_400 }) }

export interface SignedIn { db: Db; session: Session; token: string }
export async function checkToken(token: string, kinds?: Parameters<typeof authenticate>[2], chat?: string | null): Promise<SignedIn> {
  const db = await getDb(), session = await authenticate(db, token, kinds, undefined, chat)
  if (!session) throw new AppError('UNAUTHORISED', 'Please log in.')
  return { db, session, token }
}
export const requireSession = async (chat?: string) => checkToken((await cookies()).get(COOKIE)?.value ?? '', ['session'], chat ?? chatFrom(await headers()))

/** A route that needs no login. Its limit counts the caller's network. */
export const open = <P = object>(limit: LimitName, work: (c: { request: Request; params: P; db: Db; net: string }) => Promise<Response>) => serve<P>(async (request, params) => {
  assertSameOrigin(request)
  const net = network(request); assertNotBlocked(limit, net)
  const db = await getDb(), quota = await spend(db, limit, net)
  return withQuota(await work({ request, params, db, net }), quota)
})
/** A route for a logged-in person. Its limit counts that person, on every device and server together. */
export const signedIn = <P = object>(limit: LimitName, work: (c: SignedIn & { request: Request; params: P }) => Promise<Response>) => serve<P>(async (request, params) => {
  assertSameOrigin(request)
  const who = await requireSession(), quota = await spend(who.db, limit, who.session.user.id)
  return withQuota(await work({ ...who, request, params }), quota)
})
