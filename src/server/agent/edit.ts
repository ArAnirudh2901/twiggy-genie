import { lookupAllergen } from '@/domain/allergens'
import { dishes, getDish, getRestaurant, menuOf } from '@/domain/catalog'
import { foodTerms, namedRestaurant } from '@/domain/search'
import { CUISINES, type City, type Dish } from '@/domain/types'
import { readUtterance, romanise } from '@/domain/utterance'

export type Edit = { dishId: string; quantity: number; to?: string }
interface Line { dishId: string; qty: number }

const FILLER = /\b(?:please|ok|okay|actually|can you|could you|now|also|i|we|any|more|now|the|my|a|an|one|ones|dish|it|that|this|from|in|cart|order|for me|just|wala|wali|ko|se|do|de|kar|karo)\b/g
const REMOVE = /\b(?:remove|delete|drop|take (?:(?:it|this|that|them) )?(?:out|off|away)|(?:don'?t|do not|no|not) (?:want|need)|hata(?:o|na)?|nikal(?:o|na)?)\b/, SWAP = /\b(?:swap|replace|exchange|change|badal(?:o|na)?)\b(.*?)\b(?:for|with|to|into)\b(.*)$/
const TIMES = /^\W*(\d{1,2}) ?[x×] (.+?)\W*$/i
const MILDER = /\b(?:less (?:spicy|hot|teekha)|milder|mild|not (?:so |too )?spicy|kam (?:teekha|tikha|spicy))\b/, CHEAPER = /\b(?:cheaper|less expensive|sast[aie])\b/
const MORE = /^(?:(?:please|ok|okay|and|plus|also|add|give|same|bhai|i|want|need|me) )*(one|two|three|1|2|3|ek|do|teen) (?:more|aur)(?: (?:add|same|give|please|plate|plates|of|it|that|this|the|bhejo|karo|kar|do))*\W*$/
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[a-z]+/g) ?? []
const left = (s: string) => wordsOf(s.replace(FILLER, ' '))

// Every word must belong to the dish: "remove onions from the biryani" must not delete the biryani.
function meant(rest: string[], items: readonly Line[]): Line | null {
  if (!rest.length) return items.length === 1 ? items[0]! : null
  const hits = items.filter(i => { const name = wordsOf(getDish(i.dishId)!.name); return rest.every(w => name.includes(w) || name.includes(canon(w))) })
  return hits.length === 1 ? hits[0]! : null
}
const ORDERING = /^\W*(?:hai|ai|aai|are|arre)\b|\b(?:please|ok|okay|bhai|yaar|hi|hey|genie|i|we|want|need|would like|to|order|get|give|bring|send|add|also|me|us|mujhe|humko|a|an|the|some|one|two|three|four|five|ek|do|teen|plates?|of|chahiye|mangwa(?:o|do|na|dijiye)?|bhej(?:o|do|na|dijiye)?|de|kar|dena|karo)\b/g
// True only if nothing but ordering words and a number surrounds the dish, so "not", "less" or a question goes to the model.
const canon = (w: string) => foodTerms(w)[0] ?? w.replace(/s$/, '')
export function onlyOrders(text: string, dish: Dish): boolean {
  const t = romanise(text).toLowerCase(), name = wordsOf(dish.baseName).map(canon)
  if (/[?]|\b(?:do you|any)\b/.test(t) || !name.every(w => wordsOf(t).some(x => canon(x) === w))) return false
  return wordsOf(t.replace(ORDERING, ' ')).every(w => name.includes(canon(w)))
}
export function cartEdit(text: string, items: readonly Line[], may: (id: string) => boolean): Edit | null {
  if (!items.length) return null
  const t = romanise(text).toLowerCase(), times = TIMES.exec(t), swap = SWAP.exec(t)
  if (times) { const i = items.find(i => getDish(i.dishId)!.name.toLowerCase() === times[2]!.trim()), n = Number(times[1]); return i && n >= 1 && n <= 20 ? { dishId: i.dishId, quantity: n } : null }
  if (swap) {
    const item = meant(left(swap[1]!), items), milder = MILDER.test(swap[2]!), cheaper = CHEAPER.test(swap[2]!)
    const extra = left(swap[2]!.replace(MILDER, ' ').replace(CHEAPER, ' ').replace(/\b(?:something|anything|else|dish|option)\b/g, ' '))
    if (!item || (!milder && !cheaper) || extra.length) return null
    const old = getDish(item.dishId)!, shared = (d: Dish) => wordsOf(d.baseName).filter(w => wordsOf(old.baseName).includes(w)).length
    const to = menuOf(old.restaurantId).filter(d => d.baseName !== old.baseName && d.course === old.course && !items.some(i => i.dishId === d.id) && may(d.id) && (!milder || d.spiceLevel < old.spiceLevel) && (!cheaper || d.price < old.price))
      .sort((a, b) => shared(b) - shared(a) || b.rating - a.rating)[0]
    return to ? { dishId: old.id, quantity: item.qty, to: to.id } : null
  }
  const more = MORE.exec(t)
  if (more) { const n = /^\d/.test(more[1]!) ? Number(more[1]) : (({ two: 2, three: 3, do: 2, teen: 3 }) as Record<string, number>)[more[1]!] ?? 1, i = items[0]!; return items.length === 1 ? { dishId: i.dishId, quantity: Math.min(i.qty + n, 20) } : null }
  if (!REMOVE.test(t)) return null
  const rest = left(t.replace(new RegExp(REMOVE, 'g'), ' '))
  // "I do not want egg" can be an allergy, so the model reads it.
  if (/\b(?:want|need)\b/.test(t) && rest.length === 1 && lookupAllergen(rest[0]!)) return null
  const item = meant(rest, items)
  return item && { dishId: item.dishId, quantity: 0 }
}

const FOODS = 'lassi haleem pizza burger momo sushi ramen pasta sandwich fries taco shawarma kebab falooda kulfi jalebi rasgulla ladoo halwa kheer chai tea coffee juice milkshake shake coke pepsi brownie cake poha upma uttapam appam roti naan paratha rajma khichdi raita papad soup omelette maggi golgappa samosa kachori pakora dhokla kofta kulcha bhatura pulao korma vindaloo tandoori shrikhand'.split(' ')
const ON_MENU = new Set([...new Set(dishes.map(d => d.baseName))].flatMap(n => foodTerms(n)))
export const TAKES_AWAY = /\b(?:no|not|without|bina|nahi|nahin|mat|remove|hata\w*|swap|instead|cancel|or|ya)\b/i
export const TASTE = new Set('spicy teekha tikha light halka sweet meetha dessert desserts snack snacks north south indian chinese something options option'.split(' '))
const ALLERGY = /\b(?:(?:i am |i'm |im |i have |i |we )?(?:an )?(?:allergic to|allergy (?:to|of|from)|(?:can'?t|cannot|don'?t|do not|never|no) (?:eat|take|have|put|add)|avoid))\s+(?:any |the )?([a-z]+)(?:\s+(?:and|or)\s+([a-z]+))?\b|\b(?:no|without|bina)\s+([a-z]+)\b/g
// "No peanuts" is a food rule that is read elsewhere, not a dish to leave out.
export function lessAllergies(text: string): string {
  const avoid = readUtterance(text).avoidAllergens
  const known = (w: string) => !!lookupAllergen(w)?.every(a => avoid.includes(a))
  return romanise(text).toLowerCase().replace(ALLERGY, (whole, said?: string, after?: string, bare?: string) => (known(said ?? bare!) && (!after || known(after)) ? ' , ' : whole))
}
const partsOf = (text: string) => romanise(text).toLowerCase().split(/\s*(?:,|&|\+|\band\b|\baur\b|\bplus\b)\s*/)
export const unlisted = (part: string) => (TAKES_AWAY.test(part) ? [] : FOODS.filter(f => !foodTerms(f).length && wordsOf(part).some(w => w === f || w === `${f}s`)).slice(0, 1))
// Splits a list of foods into what some kitchen sells and what none does.
export function notSold(text: string): { rest: string; missing: string[] } {
  const parts = partsOf(text), missing = parts.length > 1 ? [...new Set(parts.flatMap(unlisted))].slice(0, 3) : []
  return { missing, rest: missing.length ? parts.filter(p => !unlisted(p).length).join(' ') : text }
}
const SOLD = new Map([...Map.groupBy(dishes, d => getRestaurant(d.restaurantId)!.city)].map(([city, all]) => { const each = [...new Set(all.map(d => d.baseName))].map(n => new Set(foodTerms(n))); return [city, { each, any: new Set(each.flatMap(s => [...s])) }] as const }))
const citiesWith = (terms: string[]) => [...SOLD].filter(([, s]) => s.each.some(d => terms.every(t => d.has(t)))).map(([c]) => c)
const RUNS = Map.groupBy(dishes, d => getRestaurant(d.restaurantId)!.city), SWEET = /\b(?:sweets?|meetha|mithai|desserts?)\b/
// "Something sweet" or "Chinese" in a city where no kitchen makes any.
function kindGone(part: string, city: City): { name: string; cities: City[] } | null {
  const cuisine = CUISINES.find(c => c !== 'Biryani' && c !== 'Desserts' && part.includes(c.toLowerCase())), sweet = SWEET.test(part)
  if (!cuisine && !sweet) return null
  const cities = [...RUNS].filter(([, all]) => all.some(d => (sweet ? d.course === 'dessert' : getRestaurant(d.restaurantId)!.cuisine === cuisine))).map(([c]) => c)
  return cities.includes(city) ? null : { name: sweet ? 'dessert' : /food/i.test(cuisine!) ? cuisine! : `${cuisine} food`, cities }
}
// Null unless everything the person names is missing in their city. Then no search and no model can find it either.
export function notHere(text: string, city: City): { food: string; cities: City[] } | null {
  const { avoidAllergens } = readUtterance(text), said = lessAllergies(text).replace(/[a-z]+/g, w => (avoidAllergens.length && lookupAllergen(w)?.every(a => avoidAllergens.includes(a)) ? ' ' : w))
  if (TAKES_AWAY.test(said) || namedRestaurant(text, city)) return null
  const here = SOLD.get(city)!, foods: { name: string; cities: City[] }[] = []
  for (const p of partsOf(said)) {
    const [none] = unlisted(p), all = foodTerms(p).filter(t => ON_MENU.has(t)), gone = all.filter(t => !here.any.has(t)), whole = citiesWith(all), kind = none || all.length ? null : kindGone(p, city)
    if (kind) foods.push(kind); else if (none) foods.push({ name: none, cities: [] }); else if (gone.length) foods.push(whole.length ? { name: all.join(' '), cities: whole } : { name: gone.join(' '), cities: citiesWith(gone) }); else if (all.length || wordsOf(p).some(w => TASTE.has(w))) return null
  }
  return foods.length ? { food: [...new Set(foods.map(f => f.name))].slice(0, 3).join(' or '), cities: foods[0]!.cities.filter(c => foods.every(f => f.cities.includes(c))) } : null
}
// Foods the person asked for that did not reach the cart. The names come from the menu or the list above, never from the model.
export function leftOut(text: string, items: readonly Dish[]): string[] {
  const parts = partsOf(text), have = new Set(items.flatMap(d => foodTerms(d.name)))
  if (parts.length < 2) return []
  return [...new Set(parts.filter(p => !TAKES_AWAY.test(p)).map(p => p.replace(/\bfrom\b.*/, '')).flatMap(p => {
    const none = unlisted(p), onMenu = foodTerms(p).filter(t => ON_MENU.has(t))
    return none.length ? none : onMenu.length && !onMenu.every(t => have.has(t)) ? [onMenu.join(' ')] : []
  }))].slice(0, 3)
}
