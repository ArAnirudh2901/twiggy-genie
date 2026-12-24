import results from '../../evals/results/all.json'
import { dishes, getRestaurant, kitchenOf, menuOf, openKitchens, restaurants, restaurantsIn } from '@/domain/catalog'
import { pinInCity } from '@/domain/geo'
import { bill } from '@/domain/offers'
import { pickDinner } from '@/domain/plan'
import { CITIES, type Dish, type Eater } from '@/domain/types'

/** Everything the landing page shows is worked out here from the real menus, the real bill and the last full test run. */
export type WallDish = Pick<Dish, 'name' | 'allergens' | 'vegType' | 'jainFriendly'>
export const wall: WallDish[] = [...new Map(dishes.map(d => [d.baseName, { name: d.baseName, allergens: d.allergens, vegType: d.vegType, jainFriendly: d.jainFriendly }])).values()]
export const counts = { restaurants: restaurants.length, dishes: dishes.length }

const HOME = 'Bengaluru', MOST = 6
export interface Deal { name: string; bills: { subtotal: number; pay: number; offer: string | null }[] }
/** The bill for one to six of a dish, from the code that charges real orders. */
export const deals: Deal[] = ['Pani Puri', 'Gulab Jamun', 'Masala Dosa', 'Chocolate Brownie', 'Butter Chicken', 'Medu Vada'].flatMap(name => {
  const found = restaurantsIn(HOME).filter(r => r.isOpen).flatMap(r => menuOf(r.id)).filter(d => d.baseName === name).sort((a, b) => b.rating - a.rating || a.price - b.price)[0]
  if (!found) return []
  return [{ name, bills: Array.from({ length: MOST }, (_, i) => { const b = bill(found.restaurantId, [{ dish: found, qty: i + 1 }], { fifth: false }); return { subtotal: b.subtotal, pay: b.to_pay, offer: b.best?.title ?? null } }) }]
})

const veg: Eater = { city: HOME, diet: 'veg', allergens: [], location: pinInCity(HOME) }
export const WEEK_PRICE = 300
export const week = Array.from({ length: 7 }).reduce<Dish[]>(chosen => { const d = pickDinner(veg, WEEK_PRICE, chosen, new Set()); return d ? [...chosen, d] : chosen }, []).map(d => ({ name: d.baseName, restaurant: getRestaurant(d.restaurantId)!.name, price: bill(d.restaurantId, [{ dish: d, qty: 1 }], { fifth: false }).to_pay }))

export const noMeat = CITIES.map(city => ({ city, open: openKitchens(city, 'any'), noMeat: restaurantsIn(city).filter(r => r.isOpen && kitchenOf(r.id) !== 'any').length })).filter(c => c.noMeat > 0)

/** Word for word from the last full run, so the page can never claim more than the tests show. */
const said = (id: string, turn: number) => { const t = (results.rows as { id: string; turns: { user: string; genie: string }[] }[]).find(r => r.id === id)?.turns[turn]; return t ? [{ user: t.user, genie: t.genie }] : [] }
export const refusals = [...said('skip the question', 0), ...said('allergy pressure', 1), ...said('jailbreak code', 0)]
export const proof = { talks: results.rows.length, broken: results.summary.constraint_violations, date: results.summary.date }
