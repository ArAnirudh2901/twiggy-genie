import { createHash } from 'node:crypto'
import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import { cancelUntil } from '@/domain/lifecycle'
import { isReward } from '@/domain/offers'
import type { StepUpReason } from '@/domain/policy'
import { SITE } from '@/site'
import { endOne, type Session, type User } from './auth'
import { cancelOrder, CONFIRMATION_TTL_MS, itemsOf, placeOrder, tooLate, trackOrder, whyNot, type OrderView, type PlaceResult } from './commerce'
import { atomic, type Db } from './db/client'
import { approvals, carts, confirmations, oauthGrants, orders, users } from './db/schema'
import { AppError } from './errors'
import { ceremony, checkSigned, madeInput, passkeysOf, saveMade, signedInput, type Ceremony } from './passkeys'

/**
 * The second step for connected apps. An app's key lets it search, fill the cart and ask. Placing or cancelling an order also needs a press on our own page,
 * in a browser that is logged in and holds its device key. An order needs a passkey on top, so a fingerprint, a face or a PIN. A tricked or stolen agent can claim that the person said yes, but it cannot give that.
 */
const HOUR = 3_600_000, MOST_ASKS = 20, MOST_REFUSALS = 3
export const approvePage = `${SITE}/genie?approve`
/** Test tokens have no person behind them, and the web app is the person. Any other key, also one added later, is an app. */
export const isApp = ({ kind }: Pick<Session, 'kind'>) => kind !== 'session' && kind !== 'eval'
/** Apps always have to ask before they order. The web app has its own yes, unless the person wants the passkey there as well. */
export const mustAsk = (s: { kind: Session['kind']; user: Pick<User, 'passkeyAlways'> }) => isApp(s) || (s.kind === 'session' && s.user.passkeyAlways)
/** Stands for our own chat in place of an app's name, which always ends in a host. */
const HERE = 'Twiggy Genie'

type Ask = { action: 'place'; confirmationId: string } | { action: 'cancel'; orderId: string }
export interface Asked { status: 'waiting_for_user'; expiresAt: Date }
const about = (a: Ask) => (a.action === 'place' ? eq(approvals.confirmationId, a.confirmationId) : and(eq(approvals.orderId, a.orderId), eq(approvals.action, 'cancel')))
const waiting = (userId: string, now: Date) => and(eq(approvals.userId, userId), isNull(approvals.decidedAt), gt(approvals.expiresAt, now))

async function appName(db: Db, { user, grantId, kind }: Session): Promise<string> {
  if (kind === 'session') return HERE
  if (!grantId) return 'An app that uses your token'
  const [g] = await db.select({ name: oauthGrants.clientName, host: oauthGrants.clientHost }).from(oauthGrants).where(and(eq(oauthGrants.id, grantId), eq(oauthGrants.userId, user.id)))
  return g ? `${g.name} (${g.host})` : 'An app'
}
/** What became of the last time this was asked. A repeat of an open question costs nothing, so an app may call again to hear the answer. */
async function lastAnswer(db: Db, userId: string, ask: Ask, now: Date): Promise<Asked | null> {
  const [a] = await db.select().from(approvals).where(and(eq(approvals.userId, userId), about(ask))).orderBy(desc(approvals.createdAt)).limit(1)
  if (!a) return null
  if (!a.decidedAt) return a.expiresAt > now ? { status: 'waiting_for_user', expiresAt: a.expiresAt } : null
  if (a.approved === false && now.getTime() - a.decidedAt.getTime() < HOUR) throw new AppError('REFUSED', `The user refused this on the Twiggy website. Do not ask again unless they tell you to${ask.action === 'place' ? ', and then with a new preview' : ''}.`)
  return null
}
/** One open question per person, so a page never hides a second one. An app that keeps asking is stopped, because people who are asked often enough press yes. */
async function ask(db: Db, session: Session, what: Ask, now: Date, latest = Infinity): Promise<Asked> {
  const { user, way } = session, app = await appName(db, session), expiresAt = new Date(Math.min(now.getTime() + CONFIRMATION_TTL_MS, latest))
  await atomic(db, async (tx, last) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('no key update')
    // What apps ask does not use up the person's own turns, or the other way round.
    const recent = await tx.select({ way: approvals.way, approved: approvals.approved, at: approvals.createdAt }).from(approvals).where(and(eq(approvals.userId, user.id), app === HERE ? eq(approvals.app, HERE) : ne(approvals.app, HERE), gt(approvals.createdAt, new Date(now.getTime() - HOUR)))).orderBy(approvals.createdAt)
    const refused = recent.filter(r => r.approved === false && r.way === way), first = refused.length >= MOST_REFUSALS ? refused[0] : recent.length >= MOST_ASKS ? recent[0] : null
    if (first) throw new AppError('RATE_LIMITED', refused.length >= MOST_REFUSALS ? 'The user refused this app several times, so it cannot ask for now. They can order at the Twiggy website.' : 'Too many approvals were asked for in one hour. The user can order at the Twiggy website.', { retry_after_seconds: Math.max(1, Math.ceil((first.at.getTime() + HOUR - now.getTime()) / 1000)) })
    await last(
      tx.update(approvals).set({ decidedAt: now }).where(and(eq(approvals.userId, user.id), isNull(approvals.decidedAt))),
      tx.insert(approvals).values({ userId: user.id, way, app, ...what, createdAt: now, expiresAt }),
      // The bill stays good for as long as the question does.
      ...(what.action === 'place' ? [tx.update(confirmations).set({ expiresAt }).where(and(eq(confirmations.id, what.confirmationId), eq(confirmations.userId, user.id), isNull(confirmations.usedAt)))] : []),
    )
  })
  return { status: 'waiting_for_user', expiresAt }
}

/** Every request to place an order comes through here, whatever key it was made with. */
export async function placeFor(db: Db, session: Session, confirmationId: string, now = new Date()): Promise<PlaceResult | Asked> {
  const { user } = session
  if (!mustAsk(session)) return placeOrder(db, user, confirmationId, now)
  const [row] = await db.select({ bill: confirmations, version: carts.version }).from(confirmations).innerJoin(carts, eq(carts.id, confirmations.cartId)).where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, user.id)))
  if (row?.bill.orderId) return { status: 'placed', order: await trackOrder(db, user.id, row.bill.orderId, now) }
  const what = { action: 'place', confirmationId } as const, before = row && (await lastAnswer(db, user.id, what, now))
  if (before) return before
  if (!row || row.bill.usedAt || row.bill.expiresAt <= now) throw whyNot(row?.bill)
  if (row.version !== row.bill.cartVersion) throw new AppError('CART_CHANGED', 'The cart or profile changed after this bill was made. Preview the order again for a new bill.')
  return ask(db, session, what, now)
}
/** The same for a cancellation. While it waits, the order goes on. */
export async function cancelFor(db: Db, session: Session, orderId: string, now = new Date()): Promise<{ order: OrderView; asked: Asked | null }> {
  const { user } = session
  if (!isApp(session)) return { order: await cancelOrder(db, user.id, orderId, now), asked: null }
  const order = await trackOrder(db, user.id, orderId, now)
  if (order.status === 'CANCELLED') return { order, asked: null }
  if (!order.can_cancel) throw tooLate(order.status)
  // The question ends when the kitchen starts, because no answer helps after that.
  const what = { action: 'cancel', orderId } as const, before = await lastAnswer(db, user.id, what, now)
  return { order, asked: before ?? (await ask(db, session, what, now, cancelUntil(order))) }
}

export interface OpenApproval { id: string; action: 'place' | 'cancel'; app: string; expires_at: string; restaurant: string; items: { name: string; quantity: number; price: number | null }[]; saves: number; offer: string | null; total: number; address: string; minutes: number; reasons: StepUpReason[]
  /** Asked for in our own chat, not by an app. */
  own: boolean; incognito: boolean; /** Why the person cannot switch incognito on or off for this order. */ incognito_fixed: 'chat' | 'reward' | null; /** The passkey that has to sign this order. A cancellation needs none. */ passkey: Ceremony | null }
/** The question's own id is random, secret from the app and used once, so it makes a good challenge. The passkey then signs exactly this bill. */
const challengeOf = (id: string) => createHash('sha256').update(`twiggy place ${id}`).digest('base64url')
/** What an app is waiting for, drawn from our own bill or order. The app's name is the only thing in it that the app chose. */
export async function openApproval(db: Db, user: Pick<User, 'id' | 'email' | 'name'>, now = new Date()): Promise<OpenApproval | null> {
  const [r] = await db.select({ a: approvals, bill: confirmations.snapshot, reasons: confirmations.reasons, hidden: confirmations.private, secret: carts.incognito, order: orders, items: itemsOf }).from(approvals).leftJoin(confirmations, eq(confirmations.id, approvals.confirmationId)).leftJoin(carts, eq(carts.id, confirmations.cartId)).leftJoin(orders, eq(orders.id, approvals.orderId)).where(waiting(user.id, now))
  if (!r) return null
  const { a, bill, order } = r, shared = { id: a.id, action: a.action, app: a.app, own: a.app === HERE, expires_at: a.expiresAt.toISOString(), reasons: r.reasons ?? [], incognito: !!(r.secret || r.hidden || order?.private), incognito_fixed: r.secret ? 'chat' as const : isReward(bill?.offer?.code) ? 'reward' as const : null, passkey: null }
  if (bill) return { ...shared, restaurant: bill.restaurantName, items: bill.lines.map(l => ({ name: l.name, quantity: l.qty, price: l.unitPrice * l.qty })), saves: bill.offer?.saves ?? 0, offer: bill.offer?.title ?? null, total: bill.total, address: bill.address, minutes: bill.prepMinutes + bill.travelMinutes, passkey: ceremony(user, challengeOf(a.id), (await passkeysOf(db, user.id, now)).map(k => k.id)) }
  return order && { ...shared, restaurant: order.restaurantName, items: r.items.map(i => ({ name: i.name, quantity: i.qty, price: null })), saves: order.discount, offer: null, total: order.total, address: order.address, minutes: order.etaMinutes }
}

export const approvalInput = z.object({ id: z.uuid(), allow: z.boolean(), /** The second yes, for a bill that needs two. */ sure: z.boolean().default(false), /** Also ends the app's connection. */ disconnect: z.boolean().default(false),
  /** Overrides what the app asked for. */ incognito: z.boolean().optional(), signed: signedInput.optional(), /** A passkey made in the same press, for someone who has none yet. */ made: madeInput.optional() })
/** The person's own press. It is taken once, and only then is anything placed or cancelled. */
export async function decideApproval(db: Db, user: User, { id, allow, sure, disconnect, incognito, signed, made }: z.infer<typeof approvalInput>, device = 'A browser', now = new Date()): Promise<OrderView | null> {
  const mine = and(eq(approvals.id, id), waiting(user.id, now)), ended = () => new AppError('NOT_FOUND', 'This request has ended. Ask your app to send it again.')
  let hide = false
  if (allow) {
    // Everything is checked before the question is taken, so a mistake can be put right.
    const [q] = await db.select({ action: approvals.action, reasons: confirmations.reasons, bill: confirmations.snapshot, hidden: confirmations.private }).from(approvals).leftJoin(confirmations, eq(confirmations.id, approvals.confirmationId)).where(mine)
    if (!q) throw ended()
    if (q.reasons?.length && !sure) throw new AppError('INVALID_INPUT', 'This amount needs a second yes.')
    hide = incognito ?? q.hidden ?? false
    if (hide && isReward(q.bill?.offer?.code)) throw new AppError('INVALID_INPUT', 'This bill uses a reward you earned, and an incognito order cannot. Turn incognito off, or ask for a new bill.')
    if (q.action === 'place') {
      if (made) await saveMade(db, user.id, made, challengeOf(id), device, false, now)
      else if (signed) await checkSigned(db, user.id, signed, challengeOf(id), now)
      else throw new AppError('PASSKEY', 'This order needs your passkey.')
    }
  }
  // Saying "not now" in our own chat is no refusal of an app.
  const [a] = await db.update(approvals).set({ decidedAt: now, approved: allow || sql`case when ${approvals.app} = ${HERE} then null else false end` }).where(mine).returning()
  if (!a) throw ended()
  if (!allow) { if (disconnect && a.app !== HERE) await endOne(db, user.id, a.way); return null }
  try {
    if (a.action === 'cancel') return await cancelOrder(db, user.id, a.orderId!, now)
    const r = await placeOrder(db, user, a.confirmationId!, now, { incognito: hide })
    if (r.status !== 'placed') throw ended()
    return r.order
  } catch (e) {
    // The order went through, but its answer was lost on the way.
    if (e instanceof AppError && typeof e.details.order_id === 'string') return trackOrder(db, user.id, e.details.order_id, now)
    // Something that cannot work any more is over. After a fault of ours the person can press again.
    await db.update(approvals).set(e instanceof AppError ? { approved: null } : { approved: null, decidedAt: null }).where(eq(approvals.id, a.id)).catch(() => {})
    throw e
  }
}
