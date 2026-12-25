import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { StepUpReason } from '@/domain/policy'
import { SITE } from '@/site'
import { endOne, type Session, type User } from './auth'
import { cancelOrder, CONFIRMATION_TTL_MS, itemsOf, placeOrder, tooLate, trackOrder, whyNot, type OrderView, type PlaceResult } from './commerce'
import { atomic, type Db } from './db/client'
import { approvals, carts, confirmations, oauthGrants, orders, users } from './db/schema'
import { AppError } from './errors'

/**
 * The second step for connected apps. An app's key lets it search, fill the cart and ask. Placing or cancelling an order also needs a press on our own page,
 * in a browser that is logged in and holds its device key. A tricked or stolen agent can claim that the person said yes, but it cannot make that press.
 */
const HOUR = 3_600_000, MOST_ASKS = 20, MOST_REFUSALS = 3
export const approvePage = `${SITE}/genie?approve`
/** The web app has its own yes, and test tokens have no person behind them. Any other key, also one added later, has to ask. */
export const mustAsk = ({ kind }: Pick<Session, 'kind'>) => kind !== 'session' && kind !== 'eval'

type Ask = { action: 'place'; confirmationId: string } | { action: 'cancel'; orderId: string }
export interface Asked { status: 'waiting_for_user'; expiresAt: Date }
const about = (a: Ask) => (a.action === 'place' ? eq(approvals.confirmationId, a.confirmationId) : and(eq(approvals.orderId, a.orderId), eq(approvals.action, 'cancel')))
const waiting = (userId: string, now: Date) => and(eq(approvals.userId, userId), isNull(approvals.decidedAt), gt(approvals.expiresAt, now))

async function appName(db: Db, { user, grantId }: Session): Promise<string> {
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
async function ask(db: Db, session: Session, what: Ask, now: Date): Promise<Asked> {
  const { user, way } = session, app = await appName(db, session), expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS)
  await atomic(db, async (tx, last) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('no key update')
    const recent = await tx.select({ way: approvals.way, approved: approvals.approved, at: approvals.createdAt }).from(approvals).where(and(eq(approvals.userId, user.id), gt(approvals.createdAt, new Date(now.getTime() - HOUR)))).orderBy(approvals.createdAt)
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
  if (!mustAsk(session)) return { order: await cancelOrder(db, user.id, orderId, now), asked: null }
  const order = await trackOrder(db, user.id, orderId, now)
  if (order.status === 'CANCELLED') return { order, asked: null }
  if (!order.can_cancel) throw tooLate(order.status)
  const what = { action: 'cancel', orderId } as const
  return { order, asked: (await lastAnswer(db, user.id, what, now)) ?? (await ask(db, session, what, now)) }
}

export interface OpenApproval { id: string; action: 'place' | 'cancel'; app: string; expires_at: string; restaurant: string; items: { name: string; quantity: number; price: number | null }[]; saves: number; offer: string | null; total: number; address: string; minutes: number; reasons: StepUpReason[] }
/** What an app is waiting for, drawn from our own bill or order. The app's name is the only thing in it that the app chose. */
export async function openApproval(db: Db, userId: string, now = new Date()): Promise<OpenApproval | null> {
  const [r] = await db.select({ a: approvals, bill: confirmations.snapshot, reasons: confirmations.reasons, order: orders, items: itemsOf }).from(approvals).leftJoin(confirmations, eq(confirmations.id, approvals.confirmationId)).leftJoin(orders, eq(orders.id, approvals.orderId)).where(waiting(userId, now))
  if (!r) return null
  const { a, bill, order } = r, shared = { id: a.id, action: a.action, app: a.app, expires_at: a.expiresAt.toISOString(), reasons: r.reasons ?? [] }
  if (bill) return { ...shared, restaurant: bill.restaurantName, items: bill.lines.map(l => ({ name: l.name, quantity: l.qty, price: l.unitPrice * l.qty })), saves: bill.offer?.saves ?? 0, offer: bill.offer?.title ?? null, total: bill.total, address: bill.address, minutes: bill.prepMinutes + bill.travelMinutes }
  return order && { ...shared, restaurant: order.restaurantName, items: r.items.map(i => ({ name: i.name, quantity: i.qty, price: null })), saves: order.discount, offer: null, total: order.total, address: order.address, minutes: order.etaMinutes }
}

export const approvalInput = z.object({ id: z.uuid(), allow: z.boolean(), /** The second yes, for a bill that needs two. */ sure: z.boolean().default(false), /** Also ends the app's connection. */ disconnect: z.boolean().default(false) })
/** The person's own press. It is taken once, and only then is anything placed or cancelled. */
export async function decideApproval(db: Db, user: User, { id, allow, sure, disconnect }: z.infer<typeof approvalInput>, now = new Date()): Promise<OrderView | null> {
  const mine = and(eq(approvals.id, id), waiting(user.id, now)), ended = () => new AppError('NOT_FOUND', 'This request has ended. Ask your app to send it again.')
  if (allow && !sure) {
    const [b] = await db.select({ reasons: confirmations.reasons }).from(approvals).innerJoin(confirmations, eq(confirmations.id, approvals.confirmationId)).where(mine)
    if (b?.reasons.length) throw new AppError('INVALID_INPUT', 'This amount needs a second yes.')
  }
  const [a] = await db.update(approvals).set({ decidedAt: now, approved: allow }).where(mine).returning()
  if (!a) throw ended()
  if (!allow) { if (disconnect) await endOne(db, user.id, a.way); return null }
  try {
    if (a.action === 'cancel') return await cancelOrder(db, user.id, a.orderId!, now)
    const r = await placeOrder(db, user, a.confirmationId!, now, true)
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
