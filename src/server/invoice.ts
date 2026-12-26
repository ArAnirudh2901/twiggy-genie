import { and, asc, eq, sql } from 'drizzle-orm'
import type { Session } from './auth'
import { readOrders } from './commerce'
import type { Db } from './db/client'
import { orderItems, orders } from './db/schema'
import { AppError } from './errors'
import { SITE } from '@/site'

export const INVOICES = 12
export interface Invoice {
  order_id: string; status: string; restaurant: string; address: string; placed_at: string; delivered_at: string | null; cancelled_at: string | null
  items: { name: string; quantity: number; unit_price: number; amount: number; added_by?: string | null }[]
  subtotal: number; discount: number; offer_code: string | null; total: number; charged: number; url: string
}
export const olderThan = (userId: string, before?: string) => (before ? sql`(${orders.placedAt}, ${orders.id}) < (select p.placed_at, p.id from orders p where p.id = ${before} and p.user_id = ${userId})` : undefined)

// An incognito order is in no list. Only its own number finds it, and only for its owner.
export async function invoices(db: Db, { user }: Pick<Session, 'user'>, o: { orderId?: string; restaurantId?: string; before?: string; limit?: number } = {}, now = new Date()): Promise<{ invoices: Invoice[]; more: boolean }> {
  const limit = o.orderId ? 1 : Math.min(o.limit ?? INVOICES, INVOICES)
  const found = await readOrders(db, user.id, o.orderId ? eq(orders.id, o.orderId) : and(eq(orders.private, false), o.restaurantId ? eq(orders.restaurantId, o.restaurantId) : undefined, olderThan(user.id, o.before)), limit + 1, now), page = found.slice(0, limit)
  if (o.orderId && !page.length) throw new AppError('NOT_FOUND', 'No order of yours has that number.')
  const lines = page.length ? await db.select({ orderId: orderItems.orderId, name: orderItems.name, qty: orderItems.qty, price: orderItems.unitPrice, by: orderItems.addedBy, code: orders.offerCode }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(sql`${orderItems.orderId} = any(${`{${page.map(p => p.order_id).join()}}`}::text[])`).orderBy(asc(orderItems.line)) : []
  const byOrder = Map.groupBy(lines, l => l.orderId)
  return {
    more: found.length > limit,
    invoices: page.map(p => {
      const mine = byOrder.get(p.order_id) ?? [], when = (status: string) => p.timeline.find(t => t.status === status && t.done)?.at ?? null, cancelled_at = when('CANCELLED')
      return {
        order_id: p.order_id, status: p.status, restaurant: p.restaurant.name, address: p.address, placed_at: p.placed_at, delivered_at: when('DELIVERED'), cancelled_at,
        items: mine.map(l => ({ name: l.name, quantity: l.qty, unit_price: l.price, amount: l.price * l.qty, added_by: l.by })),
        subtotal: p.total + p.discount, discount: p.discount, offer_code: mine[0]?.code ?? null, total: p.total, charged: cancelled_at ? 0 : p.total, url: `${SITE}/invoice/${p.order_id}`,
      }
    }),
  }
}
