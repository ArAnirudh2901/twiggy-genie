import { pinInCity } from '@/domain/geo'
import { getRestaurant } from '@/domain/catalog'
import { bill } from '@/domain/offers'
import { stricter } from '@/domain/policy'
import { search, type DishHit, type SearchResult } from '@/domain/search'
import type { City, Eater } from '@/domain/types'
import { readUtterance, type Utterance } from '@/domain/utterance'
import { guessSearch } from './quick'

/** What Genie would search for this person and sentence, read and run by code alone. Null when the sentence is not about food. */
export function look(text: string, eater: Eater, limit?: number, dishesPerRestaurant?: number): { u: Utterance; result: SearchResult } | null {
  const u = readUtterance(text), a = guessSearch(text, u, eater.city, false)
  if (!a) return null
  const result = search({ ...eater, diet: stricter(eater.diet, u.diet), allergens: [...eater.allergens, ...u.avoidAllergens], kitchen: u.kitchen ?? eater.kitchen }, {
    query: a.query as string, restaurantName: a.restaurant_name as string, cuisine: a.cuisine as never, course: a.course as never, lightOnly: a.light as boolean, minSpice: a.min_spice as number, maxSpice: a.max_spice as number,
    maxPrice: u.maxTotal && Math.floor(u.maxTotal / (u.quantity ?? 1)), maxEtaMinutes: u.maxEta, limit, dishesPerRestaurant,
  })
  return { u, result }
}
export interface PeekDish { id: string; name: string; veg_type: string; restaurant: string; eta_minutes: number; quantity: number; price: number; to_pay: number }
/** `match` is false when these are the closest dishes instead of what was asked for. Limits hold either way. */
export interface Peek { understood: boolean; match: boolean; found: number; dishes: PeekDish[] }

/** Three dishes for the landing page. No account, no model and nothing stored, so it is safe to leave open to everyone. */
export function peek(text: string, city: City, count = 3): Peek {
  const seen = look(text, { city, diet: 'nonveg', allergens: [], location: pinInCity(city) }, 200, 60)
  if (!seen) return { understood: false, match: false, found: 0, dishes: [] }
  const { u, result } = seen, qty = Math.min(u.quantity ?? 1, 20), once = new Set<string>()
  // Sizes of one dish are one line here.
  const all = result.hits.flatMap(h => h.dishes).filter(({ dish: d }) => { const key = `${d.restaurantId}/${d.baseName}`; return !once.has(key) && !!once.add(key) })
  // Different dishes first, then the same dish from other kitchens.
  const picked: DishHit[] = []
  for (const isNew of [(d: DishHit) => picked.every(p => p.dish.baseName !== d.dish.baseName && p.dish.restaurantId !== d.dish.restaurantId), (d: DishHit) => picked.every(p => p.dish.restaurantId !== d.dish.restaurantId), (d: DishHit) => !picked.includes(d)])
    for (const d of all) if (picked.length < count && isNew(d)) picked.push(d)
  return {
    understood: true, match: result.exactMatch, found: all.length,
    dishes: picked.map(({ dish: d, eta }) => { const b = bill(d.restaurantId, [{ dish: d, qty }], { fifth: false }); return { id: d.id, name: d.name, veg_type: d.vegType, restaurant: getRestaurant(d.restaurantId)!.name, eta_minutes: eta, quantity: qty, price: b.subtotal, to_pay: b.to_pay } }),
  }
}
