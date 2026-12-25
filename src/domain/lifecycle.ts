export const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const
export type OrderStatus = (typeof STAGES)[number] | 'CANCELLED'
export interface OrderEvent { status: OrderStatus; at: Date }

/** How long a person can change their mind. The kitchen starts when it is over, so "three minutes" and "until the kitchen starts" are one rule. */
export const CANCEL_S = 180
const ACCEPT_S = 30, FAST_CANCEL_S = 75, SECONDS_PER_MINUTE = 4
/**
 * The simulator: the whole journey is scheduled when the order is placed, so no background worker is needed.
 * A person's food arrives at the minute it was promised. In a `fast` order one food minute lasts 4 seconds, so tests need not wait.
 */
export function schedule(placedAt: Date, prepMinutes: number, travel: number, fast: boolean): OrderEvent[] {
  const minute = fast ? SECONDS_PER_MINUTE : 60, cook = fast ? FAST_CANCEL_S : CANCEL_S, out = fast ? cook + prepMinutes * minute : Math.max(cook + 30, prepMinutes * minute)
  const offsets = [0, ACCEPT_S, cook, out, out + travel * minute]
  return STAGES.map((status, i) => ({ status, at: new Date(placedAt.getTime() + offsets[i]! * 1000) }))
}
export function statusAt(events: readonly OrderEvent[], now: Date): OrderStatus {
  const past = events.filter(e => e.at <= now)
  if (past.some(e => e.status === 'CANCELLED')) return 'CANCELLED'
  return past.sort((a, b) => a.at.getTime() - b.at.getTime() || STAGES.indexOf(a.status as never) - STAGES.indexOf(b.status as never)).at(-1)?.status ?? 'PLACED'
}
/** When the kitchen starts, read from the order itself, because older orders and test orders have another window. */
export const cancelUntil = (o: { timeline: { status: string; at: string }[] }) => Date.parse(o.timeline.find(t => t.status === 'PREPARING')?.at ?? '') || 0
export const cancelTime = (o: { placed_at: string; timeline: { status: string; at: string }[] }) => { const s = Math.round((cancelUntil(o) - Date.parse(o.placed_at)) / 1000); return s >= 120 ? `${Math.floor(s / 60)} minutes` : `${s} seconds` }
export const canCancel = (s: OrderStatus) => s === 'PLACED' || s === 'ACCEPTED'
