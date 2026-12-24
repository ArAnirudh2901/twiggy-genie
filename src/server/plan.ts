import { and, asc, eq, gte } from 'drizzle-orm'
import { getDish, getRestaurant, kitchenFits } from '@/domain/catalog'
import { travelMinutes } from '@/domain/geo'
import { bill } from '@/domain/offers'
import { pickDinner } from '@/domain/plan'
import { violations } from '@/domain/policy'
import type { Dish, Eater } from '@/domain/types'
import type { Session, User } from './auth'
import { rulesFor } from './commerce'
import type { Db } from './db/client'
import { plans } from './db/schema'
import { AppError } from './errors'

export interface PlanDay { day: string; dish_id: string; name: string; veg_type: string; restaurant: string; eta_minutes: number; price: number; to_pay: number; fits: boolean }
type Owner = Pick<Session, 'user'>
const WEEK = 7
const eaterOf = (user: User): Eater => ({ ...rulesFor(user, { avoidAllergens: [], diet: null, kitchen: null }), city: user.city, location: user })
export const indiaDay = (now: Date, plus = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(now.getTime() + plus * 86_400_000))

/** Food rules can change after a plan is made, so every read checks each dish again. */
function view(user: User, row: typeof plans.$inferSelect): PlanDay {
  const d = getDish(row.dishId)!, r = getRestaurant(d.restaurantId)!, eater = eaterOf(user)
  return { day: row.day, dish_id: d.id, name: d.name, veg_type: d.vegType, restaurant: r.name, eta_minutes: d.prepMinutes + travelMinutes(r, user), price: d.price, to_pay: bill(r.id, [{ dish: d, qty: 1 }], { fifth: false }).to_pay, fits: r.isOpen && r.city === user.city && kitchenFits(r.id, eater.kitchen) && !violations(d, eater).length }
}
export async function getPlan(db: Db, { user }: Owner, now = new Date()): Promise<PlanDay[]> {
  return (await db.select().from(plans).where(and(eq(plans.userId, user.id), gte(plans.day, indiaDay(now)))).orderBy(asc(plans.day))).map(r => view(user, r))
}
export async function makePlan(db: Db, s: Owner, maxPrice: number, now = new Date()): Promise<PlanDay[]> {
  const chosen: Dish[] = [], eater = eaterOf(s.user)
  for (let i = 0; i < WEEK; i++) { const d = pickDinner(eater, maxPrice, chosen, new Set()); if (!d) throw new AppError('NOT_FOUND', `No main dish up to ₹${maxPrice} fits your food rules here. Try a higher amount.`); chosen.push(d) }
  await db.transaction(async tx => {
    await tx.delete(plans).where(eq(plans.userId, s.user.id))
    await tx.insert(plans).values(chosen.map((d, i) => ({ userId: s.user.id, day: indiaDay(now, i), dishId: d.id, maxPrice })))
  })
  return getPlan(db, s, now)
}
/** Dishes already turned down for a day stay out, so swapping moves on instead of going back and forth. */
export async function swapDay(db: Db, s: Owner, day: string, now = new Date()): Promise<PlanDay[]> {
  const rows = await db.select().from(plans).where(and(eq(plans.userId, s.user.id), gte(plans.day, indiaDay(now)))), row = rows.find(r => r.day === day)
  if (!row) throw new AppError('NOT_FOUND', 'That day is not in your plan.')
  const others = rows.filter(r => r !== row).map(r => getDish(r.dishId)!), eater = eaterOf(s.user)
  let skipped = [...row.skipped, row.dishId], next = pickDinner(eater, row.maxPrice, others, new Set(skipped))
  if (!next) { skipped = [row.dishId]; next = pickDinner(eater, row.maxPrice, others, new Set(skipped)) }
  if (!next) throw new AppError('NOT_FOUND', `Nothing else up to ₹${row.maxPrice} fits your food rules. Plan again with a higher amount.`)
  await db.update(plans).set({ dishId: next.id, skipped }).where(and(eq(plans.userId, s.user.id), eq(plans.day, day)))
  return getPlan(db, s, now)
}
export const clearPlan = (db: Db, { user }: Owner) => db.delete(plans).where(eq(plans.userId, user.id))
