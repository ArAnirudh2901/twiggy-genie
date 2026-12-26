import { pinInCity } from '@/domain/geo'
import { getRestaurant } from '@/domain/catalog'
import { bill } from '@/domain/offers'
import { stricter } from '@/domain/policy'
import { tidy } from '@/domain/spelling'
import { search, standIns, type DishHit, type SearchResult } from '@/domain/search'
import type { City, Eater } from '@/domain/types'
import { readUtterance, type Utterance } from '@/domain/utterance'
import { notHere } from './edit'
import { guessSearch } from './quick'

const under = (eater: Eater, u: Utterance): Eater => ({ ...eater, diet: stricter(eater.diet, u.diet), allergens: [...eater.allergens, ...u.avoidAllergens], kitchen: u.kitchen ?? eater.kitchen }), each = (u: Utterance) => u.maxTotal && Math.floor(u.maxTotal / (u.quantity ?? 1))

export function look(text: string, eater: Eater, limit?: number, dishesPerRestaurant?: number): { u: Utterance; result: SearchResult } | null {
  const u = readUtterance(text), a = guessSearch(text, u, eater.city, false)
  if (!a) return null
  const result = search(under(eater, u), {
    query: a.query as string, restaurantName: a.restaurant_name as string, cuisine: a.cuisine as never, course: a.course as never, lightOnly: a.light as boolean, vegOnly: a.veg_only as boolean, minSpice: a.min_spice as number, maxSpice: a.max_spice as number,
    maxPrice: each(u), maxEtaMinutes: u.maxEta, limit, dishesPerRestaurant,
  })
  return { u, result }
}
export interface PeekDish { id: string; name: string; veg_type: string; restaurant: string; eta_minutes: number; quantity: number; price: number; to_pay: number }
export interface Peek { understood: boolean; match: boolean; found: number; dishes: PeekDish[]; missing?: { food: string; cities: City[] } }
const priced = (u: Utterance) => ({ dish: d, eta }: DishHit): PeekDish => { const quantity = Math.min(u.quantity ?? 1, 20), b = bill(d.restaurantId, [{ dish: d, qty: quantity }], { fifth: false }); return { id: d.id, name: d.name, veg_type: d.vegType, restaurant: getRestaurant(d.restaurantId)!.name, eta_minutes: eta, quantity, price: b.subtotal, to_pay: b.to_pay } }

export function peek(typed: string, city: City, count = 3): Peek {
  const text = tidy(typed)
  const eater: Eater = { city, diet: 'nonveg', allergens: [], location: pinInCity(city) }, missing = notHere(text, city)
  if (missing) {
    const u = readUtterance(text), near = standIns(under(eater, u), missing.food, { maxPrice: each(u), maxEtaMinutes: u.maxEta }, count - 1).filter(({ dish: d, eta }) => d.price <= (each(u) || Infinity) && eta <= (u.maxEta || Infinity))
    return { understood: true, match: false, found: near.length, dishes: near.map(priced(u)), missing }
  }
  const seen = look(text, eater, 200, 60)
  if (!seen) return { understood: false, match: false, found: 0, dishes: [] }
  const { u, result } = seen, once = new Set<string>()
  const all = result.hits.flatMap(h => h.dishes).filter(({ dish: d }) => { const key = `${d.restaurantId}/${d.baseName}`; return !once.has(key) && !!once.add(key) })
  const picked: DishHit[] = []
  for (const isNew of [(d: DishHit) => picked.every(p => p.dish.baseName !== d.dish.baseName && p.dish.restaurantId !== d.dish.restaurantId), (d: DishHit) => picked.every(p => p.dish.restaurantId !== d.dish.restaurantId), (d: DishHit) => !picked.includes(d)])
    for (const d of all) if (picked.length < count && isNew(d)) picked.push(d)
  return {
    understood: true, match: result.exactMatch, found: all.length,
    dishes: picked.map(priced(u)),
  }
}
