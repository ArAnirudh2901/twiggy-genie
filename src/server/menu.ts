import { kitchenFits, kitchenOf, menuOf, openKitchens, restaurantsIn } from '@/domain/catalog'
import { distanceKm, travelMinutes } from '@/domain/geo'
import { bundleFor, bundlePrice } from '@/domain/offers'
import { violations } from '@/domain/policy'
import { SHELVES } from '@/domain/shelves'
import { CITIES, type City, type FoodRules, type Point } from '@/domain/types'

const openDishes = (city: City) => restaurantsIn(city).filter(r => r.isOpen).flatMap(r => menuOf(r.id))
const shelfCities = new Map(SHELVES.map(s => [s.name, CITIES.filter(c => openDishes(c).some(d => s.has.test(d.name)))]))

export function menuFor(city: City, at: Point, rules: FoodRules, kmph: number | null) {
  let hidden = 0
  const kitchens = restaurantsIn(city).filter(r => r.isOpen && kitchenFits(r.id, rules.kitchen)).map(r => {
    const travel = travelMinutes(r, at, kmph), menu = menuOf(r.id), ok = menu.filter(d => !violations(d, rules).length)
    const once = new Map(ok.toSorted((a, b) => a.rating - b.rating).map(d => [[d.name, d.price, d.spiceLevel, d.prepMinutes].join('|'), d]))
    hidden += menu.length - ok.length
    return {
      id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, km: Math.round(distanceKm(r, at) * 10) / 10, kitchen: kitchenOf(r.id), offer: bundleFor(r.id).title,
      dishes: [...once.values()].sort((a, b) => b.rating - a.rating || a.price - b.price).map(d => ({ id: d.id, name: d.name, price: d.price, veg_type: d.vegType, spice: d.spiceLevel, eta: d.prepMinutes + travel, rating: d.rating, course: d.course, light: d.light, bundle: bundlePrice(d) })),
    }
  }).filter(k => k.dishes.length).sort((a, b) => b.rating - a.rating || a.km - b.km)
  const elsewhere = Object.fromEntries([...shelfCities].filter(([, cities]) => !cities.includes(city)))
  return { city, elsewhere, kitchens, hidden, no_meat: openKitchens(city, 'no_meat'), pure_veg: openKitchens(city, 'pure_veg') }
}
