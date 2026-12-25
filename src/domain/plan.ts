import { getRestaurant, kitchenFits, menuOf, restaurantsIn } from './catalog'
import { travelMinutes } from './geo'
import { violations } from './policy'
import type { Dish, Eater } from './types'

/** The best main dish for one day of the week, pushed away from what the other days already have. */
export function pickDinner(eater: Eater, maxPrice: number, others: readonly Dish[], skip: ReadonlySet<string>): Dish | null {
  let best: Dish | null = null, top = -Infinity
  for (const r of restaurantsIn(eater.city)) {
    if (!r.isOpen || !kitchenFits(r.id, eater.kitchen)) continue
    const travel = travelMinutes(r, eater.location, eater.kmph), repeat = others.filter(o => o.restaurantId === r.id).length * 2 + others.filter(o => getRestaurant(o.restaurantId)?.cuisine === r.cuisine).length * 0.8
    for (const d of menuOf(r.id)) {
      if (d.course !== 'main' || d.price > maxPrice || skip.has(d.id) || eater.disliked?.has(d.id) || violations(d, eater).length) continue
      const score = d.rating + r.rating * 0.6 - (d.prepMinutes + travel) / 25 - repeat - others.filter(o => o.baseName === d.baseName).length * 5 + (eater.loved?.has(d.id) ? 1.5 : 0)
      if (score > top) [best, top] = [d, score]
    }
  }
  return best
}
