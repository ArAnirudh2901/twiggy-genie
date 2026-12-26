import { dishes, kitchenFits, menuOf, restaurants, restaurantsIn } from './catalog'
import { distanceKm, travelMinutes } from './geo'
import { violations } from './policy'
import { classify } from './taxonomy'
import type { Course, Cuisine, Dish, Eater, Restaurant } from './types'
import { respell } from './utterance'

export interface SearchFilters {
  query?: string; restaurantName?: string; cuisine?: Cuisine; course?: Course; lightOnly?: boolean; vegOnly?: boolean
  maxPrice?: number; minRating?: number; maxEtaMinutes?: number; minSpice?: number; maxSpice?: number; limit?: number; dishesPerRestaurant?: number
}
export interface DishHit { dish: Dish; eta: number; score: number; exact: boolean }
export interface RestaurantHit { restaurant: Restaurant; distanceKm: number; travel: number; dishes: DishHit[] }
export interface SearchResult {
  hits: RestaurantHit[]; exactMatch: boolean; apart?: boolean; ignoredTerms: string[]; exactRestaurant: boolean | null; suggestions: string[]
  hidden: { diet: number; allergen: number; price: number; time: number; closedRestaurants: number; kitchen: number }
}
const STOP = new Set('a an and any are best can dish dishes eat find food for from get give good great i in is it item items like looking me meal my nice of on or order please near something some that the this to want what with without yummy tasty hungry dinner lunch tonight today now place restaurant restaurants show under below andar ke ka ki ko kuch mujhe mera meri chahiye chaiye khana khaana khilao mangwao mangwa bhej bhejo dedo jaldi aaj raat abhi yaar bhai bina wala wali sasta accha acha hai hain aur friend friends start started starting'.split(' '))
const words = (s: string) => respell(s).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^a-z0-9]+/).filter(Boolean)
const stem = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)

const dishWords = new Map<string, Set<string>>()
const nameWords = new Map<string, Set<string>>()
for (const r of restaurants) {
  nameWords.set(r.id, new Set(words(r.name).map(stem)))
  for (const d of menuOf(r.id)) if (!dishWords.has(d.name))
    dishWords.set(d.name, new Set([...words(d.name), ...words(classify(d.baseName).words), d.course, d.vegType === 'veg' ? 'vegetarian' : d.vegType, ...(d.light ? ['light'] : [])].map(stem)))
}
const cuisineWords = new Map(restaurants.map(r => [r.cuisine, new Set(words(r.cuisine).map(stem))]))
const VOCAB = new Set([...dishWords.values(), ...cuisineWords.values(), ...nameWords.values()].flatMap(s => [...s]))
const SPELLINGS: Record<string, string> = { biriyani: 'biryani', briyani: 'biryani', biriani: 'biryani', momo: 'momo', chowmin: 'chowmein', dosai: 'dosa', idly: 'idli', vadai: 'vada', wada: 'vada', pao: 'pav', pau: 'pav', panir: 'paneer', paner: 'paneer', chawal: 'rice', murg: 'chicken', veggie: 'vegetarian' }

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return prev[b.length]!
}
function toVocab(w: string): string | undefined {
  const s = SPELLINGS[w] ?? stem(w)
  if (VOCAB.has(s)) return s
  if (s.length < 5) return undefined
  const allowed = s.length >= 8 ? 2 : 1
  let best: string | undefined, bestD = allowed + 1
  for (const v of VOCAB) if (Math.abs(v.length - s.length) <= allowed && v[0] === s[0]) { const d = editDistance(s, v); if (d < bestD) [best, bestD] = [v, d] }
  return best
}

/** Whether a word is on the menu as it stands, or only close to a word that is. */
export const menuWord = (w: string): 'exact' | 'near' | null => (VOCAB.has(stem(w)) || Object.hasOwn(SPELLINGS, w) || STOP.has(w) ? 'exact' : toVocab(w) ? 'near' : null)

export function search(eater: Eater, f: SearchFilters): SearchResult {
  const either = f.query ? dishChoices(f.query) : [], parts = f.query && !either.length ? dishParts(f.query) : []
  if (either.length && either.length <= 12) { const found = each(either.map(query => search(eater, { ...f, query })).filter(r => r.exactMatch), f); if (found) return found }
  if (parts.length > 1 && parts.length <= 12) {
    const runs = parts.map(query => scan(eater, { ...f, query, limit: 200, dishesPerRestaurant: 2 }, 0.6)), at = (r: SearchResult, id: string) => r.hits.find(h => h.restaurant.id === id)
    const both = runs.every(r => r.exactMatch) ? runs[0]!.hits.filter(h => runs.every(r => at(r, h.restaurant.id))) : []
    if (both.length) return { ...runs[0]!, hits: both.slice(0, f.limit ?? 5).map(h => ({ ...h, dishes: [...new Map(runs.flatMap(r => at(r, h.restaurant.id)!.dishes).map(d => [d.dish.id, d])).values()] })) }
    const found = runs.every(r => r.hits.length && r.exactMatch) && each(runs, f); if (found) return { ...found, apart: true }
  }
  const first = scan(eater, f, 0.6)
  if (first.hits.length || first.exactRestaurant !== null || (first.ignoredTerms.length && !foodTerms(f.query ?? '').length)) return first
  const partial = f.query ? scan(eater, f, 0.01) : first
  const next = partial.hits.length || !(f.query || f.cuisine || f.course) ? partial : scan(eater, { ...f, query: undefined, cuisine: undefined, course: undefined, limit: 3, dishesPerRestaurant: 1 }, 0)
  return next.hits.length ? { ...first, hits: next.hits, exactMatch: false } : first
}
export const openCuisines = (city: Eater['city']) => [...new Set(restaurantsIn(city).filter(r => r.isOpen).map(r => r.cuisine))]

// Several foods from different kitchens: the best kitchen of each food first, then the second best of each.
function each(runs: SearchResult[], f: SearchFilters): SearchResult | null {
  const hits = new Map<string, RestaurantHit>(), most = f.limit ?? 5, dishes = Math.max(f.dishesPerRestaurant ?? 4, runs.length), from = (id: string) => {
    const lists = runs.map(r => r.hits.find(h => h.restaurant.id === id)?.dishes ?? []), out = new Map<string, DishHit>()
    for (let i = 0; i < dishes; i++) for (const l of lists) if (l[i] && out.size < dishes) out.set(l[i]!.dish.id, l[i]!)
    return [...out.values()]
  }
  for (let i = 0; hits.size < most && runs.some(r => r.hits[i]); i++) for (const r of runs) { const h = r.hits[i]; if (h && hits.size < most && !hits.has(h.restaurant.id)) hits.set(h.restaurant.id, { ...h, dishes: from(h.restaurant.id) }) }
  return hits.size ? { ...runs.find(r => r.hits.length)!, hits: [...hits.values()], exactMatch: true } : null
}

function scan(eater: Eater, f: SearchFilters, share: number): SearchResult {
  const hidden = { diet: 0, allergen: 0, price: 0, time: 0, closedRestaurants: 0, kitchen: 0 }
  const ignoredTerms: string[] = [], terms: string[] = []
  for (const w of words(f.query ?? '')) if (!STOP.has(w)) { const v = toVocab(w); if (v) terms.push(v); else if (!/^\d+$/.test(w)) ignoredTerms.push(w) }
  const empty = (suggestions: string[] = [], exact: boolean | null = null): SearchResult => ({ hits: [], exactMatch: true, ignoredTerms, exactRestaurant: exact, suggestions, hidden })
  if (!terms.length && ignoredTerms.length) return empty()

  let pool: readonly Restaurant[] = restaurantsIn(eater.city), exactRestaurant: boolean | null = null
  if (f.restaurantName) {
    const want = words(f.restaurantName).join(' '), wanted = words(f.restaurantName).map(stem)
    const exact = pool.filter(r => words(r.name).join(' ') === want || r.id.toLowerCase() === want)
    if (!exact.length) {
      const near = pool.map(r => ({ r, n: wanted.filter(w => nameWords.get(r.id)!.has(w)).length })).filter(x => x.n > 0).sort((a, b) => b.n - a.n || b.r.rating - a.r.rating)
      return empty(near.slice(0, 3).map(x => `${x.r.name} (${x.r.id}, ${x.r.cuisine}${x.r.isOpen ? '' : ', closed'})`), false)
    }
    ;[pool, exactRestaurant] = [exact, true]
  }
  const hits: RestaurantHit[] = []
  for (const r of pool) {
    if (f.cuisine && r.cuisine !== f.cuisine) continue
    if (f.minRating && r.rating < f.minRating) continue
    if (!kitchenFits(r.id, eater.kitchen)) { if (r.isOpen) hidden.kitchen++; continue }
    const named = terms.length > 1 && terms.every(t => nameWords.get(r.id)!.has(t))
    let closedMatch = false
    const travel = travelMinutes(r, eater.location, eater.kmph), found: DishHit[] = []
    for (const d of menuOf(r.id)) {
      if (f.course && d.course !== f.course) continue
      if (f.lightOnly && !d.light) continue
      if (f.vegOnly && d.vegType !== 'veg') continue
      if (d.spiceLevel < (f.minSpice ?? 0) || d.spiceLevel > (f.maxSpice ?? 5)) continue
      const dw = dishWords.get(d.name)!
      let matched = 0, exact = true
      for (const t of terms) if (dw.has(t)) matched += 1; else if (cuisineWords.get(r.cuisine)!.has(t)) matched += 0.7; else { exact = false; if (named || (nameWords.get(r.id)!.has(t) && !isDishWord(t))) matched += 0.6 }
      if (terms.length && matched < Math.max(share * terms.length, 0.5)) continue
      if (!r.isOpen) { closedMatch ||= exact && !violations(d, eater).length; continue }
      const bad = violations(d, eater)
      if (bad.length) { if (bad.some(v => v.code === 'ALLERGEN')) hidden.allergen++; else hidden.diet++; continue }
      if (f.maxPrice && d.price > f.maxPrice) { hidden.price++; continue }
      const eta = d.prepMinutes + travel
      if (f.maxEtaMinutes && eta > f.maxEtaMinutes) { hidden.time++; continue }
      found.push({ dish: d, eta, exact, score: (terms.length ? (matched / terms.length) * 10 : 0) + d.rating + r.rating * 0.6 - eta / 25 + (eater.loved?.has(d.id) ? 1.5 : 0) })
    }
    if (closedMatch) hidden.closedRestaurants++
    if (found.length) hits.push({ restaurant: r, distanceKm: Math.round(distanceKm(r, eater.location) * 10) / 10, travel, dishes: found.sort((a, b) => b.score - a.score) })
  }
  const exactMatch = !hits.length || hits.some(h => h.dishes.some(d => d.exact)), wanted = hits.map(h => ({ ...h, dishes: h.dishes.filter(d => !eater.disliked?.has(d.dish.id)) })), enough = wanted.some(h => h.dishes.some(d => d.exact || !exactMatch))
  const kept = (enough ? wanted : hits).map(h => ({ ...h, dishes: h.dishes.filter(d => d.exact || !exactMatch).slice(0, f.dishesPerRestaurant ?? 4) })).filter(h => h.dishes.length).sort((a, b) => b.dishes[0]!.score - a.dishes[0]!.score)
  return { hits: kept.slice(0, f.limit ?? 5), exactMatch, ignoredTerms, exactRestaurant, suggestions: [], hidden }
}
export interface Nearest { over: 'price' | 'time' | 'both'; dishes: DishHit[] }
// When only the price or the time rules everything out, the dishes that miss it by the least.
export function nearest(eater: Eater, f: SearchFilters, count = 4): Nearest | null {
  const { maxPrice, maxEtaMinutes, ...rest } = f, price = maxPrice ?? 0, time = maxEtaMinutes ?? 0
  const all = (g: SearchFilters) => { const r = search(eater, { ...rest, ...g, limit: 200, dishesPerRestaurant: 50 }); return r.exactMatch ? r.hits.flatMap(h => h.dishes) : [] }
  const few = (list: DishHit[], n: number, by: (d: DishHit) => number) => { const kitchens = new Set<string>(); return list.sort((a, b) => by(a) - by(b) || b.score - a.score).filter(({ dish }) => !kitchens.has(dish.restaurantId) && !!kitchens.add(dish.restaurantId)).slice(0, n) }
  if (!price && !time) return null
  if (!price || !time) { const dishes = few(all({}), count, d => (price ? d.dish.price : d.eta)); return dishes.length ? { over: price ? 'price' : 'time', dishes } : null }
  const slower = few(all({ maxPrice }), count, d => d.eta), dearer = few(all({ maxEtaMinutes }), count, d => d.dish.price)
  if (!slower.length && !dearer.length) { const dishes = few(all({}), count, d => d.dish.price / price + d.eta / time); return dishes.length ? { over: 'both', dishes } : null }
  if (!dearer.length) return { over: 'time', dishes: slower }
  if (!slower.length) return { over: 'price', dishes: dearer }
  return { over: 'both', dishes: [...slower.slice(0, count / 2), ...dearer.slice(0, count / 2)] }
}
const DISH_VOCAB = new Set([...dishWords.values()].flatMap(s => [...s]))
const NOT_FOOD = new Set(['veg', 'vegetarian', 'nonveg', 'main', 'side', 'snack', 'dessert', 'sweet', 'meetha', 'light', 'healthy', 'special', 'large', 'regular', 'combo', 'meal', 'platter', 'free'])
const isDishWord = (w: string) => DISH_VOCAB.has(w) && !NOT_FOOD.has(w)
// "Hot chilli" is a taste. "Chilli paneer" is a dish.
export const foodTerms = (text: string) => { const found = [...new Set(words(text).filter(w => !STOP.has(w)).map(toVocab).filter((w): w is string => !!w && isDishWord(w)))]; return found.length === 1 && found[0] === 'chilli' ? [] : found }
const RICE = new Set(['biryani', 'rice', 'khichdi']), kinds = (name: string) => new Set(foodTerms(name).filter(t => t !== 'masala').map(t => (RICE.has(t) ? 'rice' : t)))
const named = new Map([...new Set(dishes.map(d => d.baseName))].map(n => [n, { terms: new Set(foodTerms(n)), kinds: [...kinds(n)] }]))
const middle = (n: number[]) => [...n].sort((a, b) => a - b)[n.length >> 1]!
// The city does not sell the dish at all, so these resemble it: same main word, course, heat and price.
export function standIns(eater: Eater, food: string, f: Pick<SearchFilters, 'maxPrice' | 'maxEtaMinutes'> = {}, count = 4): DishHit[] {
  const terms = foodTerms(food), wanted = dishes.filter(d => { const has = named.get(d.baseName)!.terms; return terms.every(t => has.has(t)) })
  if (!terms.length || !wanted.length) return []
  const words = kinds(food), course = wanted[0]!.course, heat = middle(wanted.map(d => d.spiceLevel)), price = middle(wanted.map(d => d.price)), names = new Set<string>(), kitchens = new Set<string>()
  const shared = (d: Dish) => named.get(d.baseName)!.kinds.filter(w => words.has(w)).length
  const all = (g: SearchFilters) => search(eater, { ...g, limit: 200, dishesPerRestaurant: 50 }).hits.flatMap(h => h.dishes).filter(({ dish: d }) => d.course === course || shared(d)), fits = all(f)
  const like = ({ dish: d }: DishHit) => 3 * shared(d) + (d.course === course ? 2 : 0) - Math.abs(d.spiceLevel - heat) - Math.abs(d.price - price) / 100
  return (fits.length ? fits : all({})).map(h => ({ h, like: like(h) })).sort((a, b) => b.like - a.like || b.h.score - a.h.score).map(x => x.h).filter(({ dish: d }) => !names.has(d.baseName) && !kitchens.has(d.restaurantId) && !!names.add(d.baseName) && !!kitchens.add(d.restaurantId)).slice(0, count)
}
export const dishParts = (q: string) => q.split(/\s*(?:,|&|\+|\band\b|\baur\b|\bplus\b)\s*/i).filter(p => foodTerms(p).length)
// "Paneer or chicken biryani" means two biryanis, when the menu has such a dish.
export function dishChoices(q: string): string[] {
  const said = q.replace(/\b(?:no|not|without|avoid|except|minus|bina)\b[^,.;]*/gi, ' ').split(/\s*(?:\/|\b(?:or|ya)\b)\s*/i)
  if (said.length < 2) return []
  const foods = said.flatMap((p, i) => (i < said.length - 1 ? p.split(',') : [p])).filter(p => foodTerms(p).length), last = foods.at(-1) ?? '', head = foodTerms(last).at(-1)
  if (foods.length < 2) return []
  if (words(last).filter(w => !STOP.has(w)).length < 2) return foods
  return foods.map(p => { const own = foodTerms(p); return own.length === 1 && own[0] !== head && [...named.values()].some(n => n.terms.has(own[0]!) && n.terms.has(head!)) ? `${p} ${head}` : p })
}
export const namedRestaurant = (text: string, city: Eater['city']) => restaurantsIn(city).find(r => text.toLowerCase().includes(r.name.toLowerCase()))?.name ?? /\bfrom (?:the )?([A-Z][\w']*(?: (?:[A-Z][\w']*|\d+)){1,3})/.exec(text)?.[1]
