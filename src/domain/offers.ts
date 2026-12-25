import { menuOf } from './catalog'
import type { Course, Dish } from './types'

export interface Line { dish: Dish; qty: number }
/** `fifth` is true when the user's next order is their fifth, tenth and so on. `coupon` is true while they hold a coupon for inviting a friend. */
export interface OfferContext { fifth: boolean; coupon?: boolean }
export interface AppliedOffer { code: string; title: string; saves: number }
export interface Bill { subtotal: number; best: AppliedOffer | null; to_pay: number }
export interface BundlePrice { count: number; pay: number; each: number; instead: number }
export interface SmartAdd { dish_id: string; name: string; quantity: number; extra: number; worth: number }
interface Offer { code: string; title: string; saving: (lines: readonly Line[], subtotal: number) => number }
interface Bundle { code: string; title: string; courses: readonly Course[]; every: number }

const SWEETS: Bundle = { code: '3FOR2', title: '3 snacks or desserts for the price of 2', courses: ['snack', 'dessert'], every: 3 }
const MAINS: Bundle = { code: '4FOR3', title: '4 mains for the price of 3', courses: ['main'], every: 4 }
export const bundleFor = (restaurantId: string): Bundle => (menuOf(restaurantId).some(d => SWEETS.courses.includes(d.course)) ? SWEETS : MAINS)

const bundleSaving = (b: Bundle, lines: readonly Line[]) => lines.filter(l => b.courses.includes(l.dish.course)).flatMap(l => Array<number>(l.qty).fill(l.dish.price)).sort((x, y) => y - x).reduce((s, p, i) => s + ((i + 1) % b.every === 0 ? p : 0), 0)
const COUPONS: readonly Offer[] = [
  { code: 'SAVE10', title: '10% off orders from ₹299, up to ₹60', saving: (_, sub) => (sub >= 299 ? Math.min(60, Math.floor(sub / 10)) : 0) },
  { code: 'FAMILY150', title: '₹150 off orders from ₹999', saving: (_, sub) => (sub >= 999 ? 150 : 0) },
]
const FIFTH: Offer = { code: 'FIFTH75', title: '₹75 off every fifth order from ₹199', saving: (_, sub) => (sub >= 199 ? 75 : 0) }
/** What one invited friend is worth. */
export const REFERRAL = { code: 'FRIEND200', amount: 200, minOrder: 499, friendMin: 299, days: 60, most: 10, perDays: 30 } as const
/** Offers a person earned. Using one would leave a trace of an incognito order, so those cannot. */
export const isReward = (code: string | undefined) => code === FIFTH.code || code === REFERRAL.code
const FRIEND: Offer = { code: REFERRAL.code, title: `₹${REFERRAL.amount} off for inviting a friend`, saving: (_, sub) => (sub >= REFERRAL.minOrder ? REFERRAL.amount : 0) }

export function offersFor(restaurantId: string, ctx: OfferContext): Offer[] {
  const b = bundleFor(restaurantId)
  return [{ code: b.code, title: b.title, saving: lines => bundleSaving(b, lines) }, ...COUPONS, ...(ctx.fifth ? [FIFTH] : []), ...(ctx.coupon ? [FRIEND] : [])]
}
export const subtotalOf = (lines: readonly Line[]) => lines.reduce((s, l) => s + l.dish.price * l.qty, 0)

/** One offer per order. The customer always gets the one that saves the most. */
export function bill(restaurantId: string, lines: readonly Line[], ctx: OfferContext): Bill {
  const subtotal = subtotalOf(lines)
  let best: AppliedOffer | null = null
  for (const o of offersFor(restaurantId, ctx)) { const saves = o.saving(lines, subtotal); if (saves > (best?.saves ?? 0)) best = { code: o.code, title: o.title, saves } }
  return { subtotal, best, to_pay: subtotal - (best?.saves ?? 0) }
}
export function withCode(restaurantId: string, lines: readonly Line[], code: string, ctx: OfferContext): AppliedOffer | null {
  const o = offersFor(restaurantId, ctx).find(o => o.code === code.trim().toUpperCase()), saves = o?.saving(lines, subtotalOf(lines)) ?? 0
  return o && saves > 0 ? { code: o.code, title: o.title, saves } : null
}
/** "One is ₹150, three are ₹300": the deal on a dish before anything is in the cart. */
export function bundlePrice(dish: Dish): BundlePrice | null {
  const b = bundleFor(dish.restaurantId)
  if (!b.courses.includes(dish.course)) return null
  const pay = dish.price * (b.every - 1)
  return { count: b.every, pay, each: Math.round(pay / b.every), instead: dish.price * b.every }
}
/** Dishes that cost clearly less when added to this cart, priced by running the real bill again. */
export function smartAdds(restaurantId: string, lines: readonly Line[], ctx: OfferContext, allowed: (d: Dish) => boolean, maxPay: number | null, limit = 2): SmartAdd[] {
  if (!lines.length) return []
  const now = bill(restaurantId, lines, ctx).to_pay, have = new Map(lines.map(l => [l.dish.id, l.qty]))
  const found = menuOf(restaurantId).filter(allowed).flatMap(dish => [1, 2].flatMap(quantity => {
    const next = have.has(dish.id) ? lines.map(l => (l.dish.id === dish.id ? { dish, qty: l.qty + quantity } : l)) : [...lines, { dish, qty: quantity }]
    const pay = bill(restaurantId, next, ctx).to_pay, extra = pay - now, worth = dish.price * quantity
    return (have.get(dish.id) ?? 0) + quantity > 20 || extra > worth * 0.6 || (maxPay !== null && pay > maxPay) ? [] : [{ dish_id: dish.id, name: dish.name, base: dish.baseName, quantity, extra, worth, off: 1 - extra / worth, known: have.has(dish.id), rating: dish.rating }]
  }))
  found.sort((a, b) => b.off - a.off || Number(b.known) - Number(a.known) || b.rating - a.rating || a.extra - b.extra)
  return [...new Map(found.reverse().map(f => [f.base, f])).values()].sort((a, b) => b.off - a.off || Number(b.known) - Number(a.known) || b.rating - a.rating || a.extra - b.extra).slice(0, limit).map(({ off, known, rating, base, ...f }) => f)
}
