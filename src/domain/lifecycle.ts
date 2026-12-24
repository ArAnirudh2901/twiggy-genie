export const STAGES = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const
export type OrderStatus = (typeof STAGES)[number] | 'CANCELLED'
export interface OrderEvent { status: OrderStatus; at: Date }

const ACCEPT_S = 30, PREPARE_S = 75, SECONDS_PER_MINUTE = 4
/** The simulator: the whole journey is scheduled when the order is placed, so no background worker is needed. One food minute lasts 4 real seconds. */
export function schedule(placedAt: Date, prepMinutes: number, travel: number): OrderEvent[] {
  const out = PREPARE_S + prepMinutes * SECONDS_PER_MINUTE
  const offsets = [0, ACCEPT_S, PREPARE_S, out, out + travel * SECONDS_PER_MINUTE]
  return STAGES.map((status, i) => ({ status, at: new Date(placedAt.getTime() + offsets[i]! * 1000) }))
}
export function statusAt(events: readonly OrderEvent[], now: Date): OrderStatus {
  const past = events.filter(e => e.at <= now)
  if (past.some(e => e.status === 'CANCELLED')) return 'CANCELLED'
  return past.sort((a, b) => a.at.getTime() - b.at.getTime() || STAGES.indexOf(a.status as never) - STAGES.indexOf(b.status as never)).at(-1)?.status ?? 'PLACED'
}
export const canCancel = (s: OrderStatus) => s === 'PLACED' || s === 'ACCEPTED'
