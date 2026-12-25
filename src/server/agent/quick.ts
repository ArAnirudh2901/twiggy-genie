import { lookupAllergen, normaliseAllergens } from '@/domain/allergens'
import { dishParts, foodTerms, namedRestaurant, search, type SearchFilters } from '@/domain/search'
import { CUISINES, type Diet, type Eater } from '@/domain/types'
import type { ChangeInput } from '../profile'
import { romanise, type Utterance } from '@/domain/utterance'

export type Quick = { kind: 'track' } | { kind: 'cancel' } | { kind: 'cart' } | { kind: 'clear' } | { kind: 'usual'; at?: string } | { kind: 'quantity'; n: number } | { kind: 'pick'; index: number; n?: number } | { kind: 'vague' }
const TRACK = /^(?:please )?(?:track(?: (?:my|the))?(?: order)?|where(?:'s| is) (?:my|the) (?:order|food)|(?:my )?order status|status(?: of (?:my|the) order)?|(?:mera )?(?:order|khana) kahan (?:hai|pahuncha)|kitna time lagega)[?.! ]*$/i
const CANCEL = /^(?:please |i want to |can you )?cancel (?:my |the |this |last )?(?:latest |last )?order(?: please)?[?.! ]*$|^order cancel (?:karo|kar do|kardo)[.! ]*$/i
const CART = /^(?:show|view|see|open|what(?:'s| is) in)(?: me)? (?:my |the )?(?:cart|order so far)[?.! ]*$|^(?:my )?cart(?: dikhao)?[?.! ]*$/i
const CLEAR = /^(?:empty|clear|reset) (?:my |the )?cart[.! ]*$|^start over[.! ]*$|^cart (?:khaali|khali) (?:karo|kar do)[.! ]*$/i
const USUAL = /\b(?:my|the) usual\b(?:.*?\bfrom ([\w' ]{2,40}))?|\bsame as last time\b|\bhamesha wala\b/i
const QUANTITY = /^(?:please |ok |okay |actually )*(?:make (?:it|that|them)|change (?:it|that|quantity) to|(?:ek|do|teen|chaa?r|paanch) kar ?do)\b(?: (?:to )?(?:\d{1,2}|[a-z]+))?(?: (?:plates?|portions?|of (?:them|those|it)|instead|please))*[.! ]*$/i
const VAGUE = /^(?:(?:hi+|hello|hey|namaste|yo)(?: genie)?|help|i(?:'m| am) (?:so |very |really )?hungry|(?:please )?(?:(?:can you |could you )?(?:get|order|give|find|suggest|recommend|bring|i want|i need|want)(?: me)? )?(?:something|anything|some food|food|a meal|kuch)(?: (?:really|very|nice|good|tasty|yummy|great|delicious|to eat|for me|accha|acha|badhiya|khana|khilao|special|new|different))*|surprise me|(?:mujhe |bahut )*bhook lagi(?: hai)?|kya khau?n?)(?: please)?[.!? ]*$/i

const ORDINAL: Record<string, number> = { first: 0, '1st': 0, pehla: 0, pehli: 0, pehle: 0, second: 1, '2nd': 1, doosra: 1, dusra: 1, doosri: 1, dusri: 1, third: 2, '3rd': 2, teesra: 2, tisra: 2, fourth: 3, '4th': 3, last: -1 }
const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, do: 2, teen: 3 }
const PICK = new RegExp(`^(?:(?:ok|okay|please|yes|haan|i'?ll take|i'?ll have|i want|give me|get me|add|order)[ ,]+)*(?:(\\d{1,2}|${Object.keys(COUNT).join('|')}) (?:x |of |plates? of )?)?(?:the )?(${Object.keys(ORDINAL).join('|')})(?: (?:one|option|dish|wala|wali|vala))?(?:[ ,]+(?:please|thanks|de do|dedo|chahiye))?[.! ]*$`, 'i')

export function quickIntent(text: string, u: Utterance): Quick | null {
  if (TRACK.test(text)) return { kind: 'track' }
  if (CANCEL.test(text)) return { kind: 'cancel' }
  if (CART.test(text)) return { kind: 'cart' }
  if (CLEAR.test(text)) return { kind: 'clear' }
  const usual = USUAL.exec(text)
  if (usual) return { kind: 'usual', at: usual[1]?.trim() }
  if (QUANTITY.test(text) && u.quantity && u.quantity <= 20 && !u.maxTotal) return { kind: 'quantity', n: u.quantity }
  const pick = PICK.exec(text)
  if (pick) return { kind: 'pick', index: ORDINAL[pick[2]!.toLowerCase()]!, n: pick[1] ? (COUNT[pick[1].toLowerCase()] ?? Number(pick[1])) : undefined }
  return VAGUE.test(text) ? { kind: 'vague' } : null
}
const LEAD = String.raw`^(?:(?:please|can you|could you|i want to|i need to|i would like to|ok|okay|actually|hey genie)[, ]+)*`, SET = '(?:set|change|make|update|switch|raise|increase|lower|reduce|cut|remove|delete|drop|clear|forget)'
const PLACE = new RegExp(String.raw`${LEAD}(?:(?:change|update|set|edit|switch|add|use|enter|give)\s+(?:(?:to|my|the|a|an|this|another|different|new|delivery|home|office|current|other)\s+)*(?:address|location)\b|deliver (?:it |this |that |the food |my (?:food|order) )?(?:to\b|somewhere else))|\baddress (?:badlo|badal do|change karo|change kar do)`, 'i')
/** The person wants to say where the food goes. That needs a spot on a map, so the page asks for it. */
export const wantsPlace = (text: string) => PLACE.test(text)
const BUDGET = new RegExp(String.raw`\b${SET}\s+(?:my |the )?(?:usual |normal |default )?budget\b`, 'i'), DIET = new RegExp(String.raw`\b${SET}\s+(?:my |the )?(?:diet|profile|kitchens?|settings?)\b|\b(?:from now on|for good|permanently)\b`, 'i')
const EATS: [Diet, RegExp][] = [['nonveg', /\bto (?:non[- ]?veg(?:etarian)?|everything|anything)\b/i], ['eggetarian', /\bto egg(?:etarian|itarian)\b/i], ['jain', /\bto jain\b/i], ['veg', /\bto (?:pure |only )?veg(?:etarian)?\b/i]]
const MORE_ALLERGY = /\b(?:add|put|save|include)\b.{1,60}\b(?:to|in|under) my (?:allerg|profile)|\bremember\b.{0,30}\ballergic\b/i, LESS_ALLERGY = /\b(?:remove|delete|drop|take)\b.{1,60}\bfrom my (?:allerg|profile)|\bremove my .{1,40}\ballerg|\b(?:no longer|not) allergic\b/i, FOR_NOW = /\b(?:this order|today|tonight|this time|right now)\b/i
/** A setting the person clearly asks to change for good. Code reads it, so no text from a kitchen or a model can ask for one. An allergy mentioned while ordering counts for that order and is not a setting. */
export function settingsIn(text: string, u: Utterance): ChangeInput | null {
  if (FOR_NOW.test(text)) return null
  const name = /\b(?:change|set|update|make) my name (?:to|as) (\p{L}[\p{L}\p{M} .'-]{0,58})/iu.exec(text)?.[1]?.trim()
  if (name) return { name }
  const out: ChangeInput = {}
  if (BUDGET.test(text)) {
    const n = Number(/(\d{1,3}(?:,\d{2,3})+|\d{2,6})\b/.exec(text)?.[1]?.replace(/,/g, ''))
    if (n && n <= 100_000) out.budget = n; else if (!n && /\b(?:remove|delete|drop|clear|forget)\b/i.test(text)) out.budget = null
  }
  const less = LESS_ALLERGY.test(text)
  if (less || MORE_ALLERGY.test(text)) {
    const words = text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [], named = normaliseAllergens([...words, ...words.slice(1).map((w, i) => `${words[i]} ${w}`)].filter(w => lookupAllergen(w)))
    if (named.length) out[less ? 'remove_allergies' : 'add_allergies'] = named
  }
  if (DIET.test(text)) { const said = EATS.find(([, r]) => r.test(text))?.[0] ?? u.diet; if (said) out.diet = said; if (/\bvegan\b/i.test(text)) out.add_allergies = ['dairy', 'egg']; if (u.kitchen) out.kitchen = u.kitchen }
  return Object.keys(out).length ? out : null
}
/** The search a person would obviously run for this sentence. Doing it up front saves a whole model round trip. */
export function guessSearch(text: string, u: Utterance, city: Eater['city'], hasCart: boolean): Record<string, unknown> | null {
  const t = romanise(text).toLowerCase(), restaurant = namedRestaurant(text, city), args: Record<string, unknown> = {}
  if (hasCart && /\b(?:swap|replace|remove|delete|instead of|less|the (?:first|second|third|last)|cheaper|quantity)\b/.test(t)) return null
  const cuisine = CUISINES.find(c => c !== 'Desserts' && c !== 'Biryani' && t.includes(c.toLowerCase())), terms = dishParts(restaurant ? t.replace(restaurant.toLowerCase(), ' ') : t).map(p => foodTerms(p).filter(w => !(lookupAllergen(w) ?? []).some(a => u.avoidAllergens.includes(a)) && !cuisine?.toLowerCase().includes(w)).join(' ')).filter(Boolean)
  if (restaurant) args.restaurant_name = restaurant
  if (cuisine) args.cuisine = cuisine
  if (terms.length) args.query = terms.join(' and ')
  if (/\b(?:not|non|no|less|kam)[- ](?:too |very |so )?(?:spicy|teekha|tikha)|\bmild\b/.test(t)) args.max_spice = 1; else if (/\b(?:spicy|teekha|tikha|fiery)\b/.test(t)) args.min_spice = 3
  if (/\b(?:light|halka)\b/.test(t)) args.light = true
  if (/\b(?:dessert|sweet|meetha|mithai)s?\b/.test(t)) args.course = 'dessert'; else if (/\bsnacks?\b/.test(t)) args.course = 'snack'; else if (!terms.length && /\b(?:lunch|dinner|meal|khana)\b/.test(t)) args.course = 'main'
  const signal = Object.keys(args).length > 0 || u.maxTotal || u.maxEta || u.kitchen || (u.diet && /\bfood|khana\b/.test(t))
  return signal ? args : null
}
const SLOTS: [number, string, [string, SearchFilters][]][] = [
  [5, 'morning', [['Idli or dosa', { query: 'tiffin' }], ['Something light', { lightOnly: true }], ['Aloo paratha', { query: 'paratha' }], ['Under ₹200', { maxPrice: 200 }]]],
  [11, 'afternoon', [['A thali', { query: 'thali' }], ['Biryani', { query: 'biryani' }], ['Something light', { lightOnly: true, course: 'main' }], ['Spicy, under ₹300', { minSpice: 3, maxPrice: 300 }], ['South Indian', { cuisine: 'South Indian' }]]],
  [16, 'evening', [['Chaat', { query: 'chaat' }], ['Vada pav', { query: 'vada pav' }], ['Something sweet', { course: 'dessert' }], ['A quick snack', { course: 'snack' }]]],
  [19, 'evening', [['Biryani', { query: 'biryani' }], ['North Indian', { cuisine: 'North Indian' }], ['Spicy, under ₹300', { minSpice: 3, maxPrice: 300 }], ['Something light', { lightOnly: true, course: 'main' }], ['Something sweet', { course: 'dessert' }]]],
  [23, 'evening', [['Something light', { lightOnly: true }], ['Something sweet', { course: 'dessert' }], ['Quick, under 30 minutes', { maxEtaMinutes: 30 }]]],
]
/** The search behind one of our own suggestion chips, word for word, or null for anything a person wrote differently. */
export function themeSearch(text: string): Record<string, unknown> | null {
  const f = SLOTS.flatMap(s => s[2]).find(([label]) => label === text)?.[1]
  return f ? Object.fromEntries(Object.entries({ query: f.query, cuisine: f.cuisine, course: f.course, light: f.lightOnly, max_price: f.maxPrice, min_spice: f.minSpice, max_eta_minutes: f.maxEtaMinutes, limit: 10 }).filter(([, v]) => v !== undefined)) : null
}
/** Different dishes from different kitchens, in a new order each time, so people do not all see the same few. */
export function variety<T extends { name: string; restaurant_id: string }>(list: T[], n: number, random: () => number = Math.random): T[] {
  const names = new Set<string>(), kitchens = new Set<string>()
  return shuffle(list, random).filter(d => { const base = d.name.toLowerCase(); if (names.has(base) || kitchens.has(d.restaurant_id)) return false; names.add(base); kitchens.add(d.restaurant_id); return true }).slice(0, n)
}
export const indiaHour = (now: Date) => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now))
const slotAt = (now: Date) => { const h = indiaHour(now); return h < 5 ? SLOTS.at(-1)! : SLOTS.findLast(s => h >= s[0])! }
export const partOfDay = (now: Date) => slotAt(now)[1]
function shuffle<T>(list: readonly T[], random: () => number): T[] { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] } return a }
/** Random ideas for this person and this time of day: up to two themes and two real dishes they could order right now. */
export function ideas(eater: Eater, now: Date, random: () => number = Math.random): { part: string; chips: string[] } {
  const slot = slotAt(now), themes = slot[2].map(([label, f]) => ({ label, r: search(eater, { ...f, limit: 10 }) })).filter(t => t.r.hits.length && t.r.exactMatch)
  const dishes = [...new Map(shuffle(themes.flatMap(t => t.r.hits.flatMap(h => h.dishes.map(d => d.dish))), random).map(d => [d.baseName, d])).values()].slice(0, 2)
  const named = dishes.map((d, i) => (i ? d.baseName : `${d.baseName} under ₹${Math.ceil(d.price / 50) * 50}`))
  return { part: slot[1], chips: shuffle([...shuffle(themes, random).slice(0, 4 - named.length).map(t => t.label), ...named], random) }
}
