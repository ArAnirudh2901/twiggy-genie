import { lookupAllergen, normaliseAllergens } from '@/domain/allergens'
import { restaurantsIn } from '@/domain/catalog'
import { dishChoices, dishParts, foodTerms, namedRestaurant, search, type SearchFilters } from '@/domain/search'
import { CUISINES, type Diet, type Eater } from '@/domain/types'
import type { ChangeInput } from '../profile'
import { romanise, type Utterance } from '@/domain/utterance'

export type Quick = { kind: 'track' } | { kind: 'cancel' } | { kind: 'cart' } | { kind: 'clear' } | { kind: 'usual'; at?: string } | { kind: 'quantity'; n: number } | { kind: 'pick'; index: number; n?: number } | { kind: 'vague' } | { kind: 'last'; again: boolean }
const TRACK = /^(?:please )?(?:track(?: (?:my|the))?(?: order)?|where(?:'s| is) (?:my|the) (?:order|food)|(?:my )?order status|status(?: of (?:my|the) order)?|(?:mera )?(?:order|khana) kahan (?:hai|pahuncha)|kitna time lagega)[?.! ]*$/i
const MINE = String.raw`\b(?:my|the|mera|meri|mere)\s+(?:(?:last|latest|previous|recent|current|other|pichh?l[aei]|food|dinner|lunch)\s+)?(?:orders?|food|khana|delivery|parcel)\b`, ASKS = String.raw`\b(?:how (?:long|far|much (?:more |longer )?(?:time|longer))|when|where|kab|kahan|kidhar|kitn[aei] (?:time|der|samay))\b`
const WAITING = new RegExp(`${ASKS}.{0,40}${MINE}|${MINE}.{0,30}(?:${ASKS}|\\b(?:on (?:the|its) way|here yet|arrived|coming|late|still|not (?:yet |still )?(?:come|came|reach\\w*|arriv\\w*|here|deliver\\w*)|aaya|aayega|pahunch\\w*)\\b)|^(?:when|where|how long)(?: is| will| does)? (?:food|order|delivery|khana)\\b|^(?:food|order|delivery|khana) (?:when|where|kab|kahan|not (?:come|reach\\w*|arriv\\w*))\\b`, 'i')
const LAST = /\b(?:my|the|that|same|mera|meri|repeat|re-?order)\b.{0,12}\b(?:last|previous|earlier|recent|pichh?l[aei])\s+(?:order|meal|food|khana|dinner|lunch|time)\b|\bre-?order\b|\b(?:same|order) (?:thing |order |food )?again\b/i, AGAIN = /\b(?:again|repeat|re-?order|same|dobara|phir se)\b/i
const CANCEL = /^(?:please |i want to |can you )?cancel (?:my |the |this |last |previous )?(?:latest |last |previous )?order(?: please)?[?.! ]*$|^order cancel (?:karo|kar do|kardo)[.! ]*$|^(?:(?:please|ok|sorry|bhai|i|we|do|don'?t|not|no|now|need|want|to|can|you|it|that|this|my|the|last|latest|order|food|any ?more)\s+)+cancel(?:\s+(?:it|this|that|my|the|order|food|now|please|karo|kar|do|kardo|i|don'?t|not|want|need|any ?more))*[.! ]*$/i
const BOX = '(?:cart|tiffin|basket|dabba|bag)', CART = new RegExp(`^(?:show|view|see|open|what(?:'s| is)?(?: all)?(?: (?:i|we) have)?(?: there)? in)(?: me)? (?:my |the )?(?:${BOX}|order so far)(?: please)?[?.! ]*$|^(?:my )?${BOX}(?: (?:dikhao|show|open)(?: me)?)?[?.! ]*$`, 'i')
const BILL = /^(?:(?:please|ok|okay|now|so|bhai|genie|can you|could you|let me|i want to|i want)[, ]+)*(?:(?:show|see|view|give|get|check|tell|send|make|calculate|what(?:'?s| is| will be)?)(?: me| us)?\s+)?(?:(?:the|my|our|a|full|final|whole|mera|meri)\s+)*(?:total |order )?(?:bill|total|check ?out|amount to pay)(?:\s+(?:amount|price|cost|please|now|so far|dikhao|dikha do|batao|bata do|do|de do|bhejo|kitna|hai|hua|hoga))*[?.! ]*$|^(?:total )?kitna (?:hua|hoga|lagega)[?.! ]*$|^how much (?:do i (?:have to )?pay|(?:is it |will it be )?in total)[?.! ]*$/i
const CLEAR = new RegExp(`^(?:please )?(?:(?:empty|clear|reset) (?:out )?(?:my |the |this )?${BOX}|(?:remove|delete|take out) (?:everything|all(?: (?:the )?(?:dishes|items|food))?)(?: (?:from|in) (?:my |the |this )?${BOX})?|(?:all|everything) (?:remove|delete|clear)(?: (?:from|in) (?:my |the |this )?${BOX})?|(?:make )?(?:my |the )?${BOX} (?:empty|clear)(?: (?:it|do|please|karo|kar do))?|start over|(?:mera |meri |pura |poora )?${BOX} (?:khaali|khali) (?:karo|kar do|kar dijiye)|sab(?: kuch)? (?:hatao|hata do|nikalo|nikal do))(?: please)?[.! ]*$`, 'i')
const USUAL = /\b(?:my|the) usual\b(?:.*?\bfrom ([\w' ]{2,40}))?|\bsame as last time\b|\bhamesha wala\b/i
const QUANTITY = /^(?:please |ok |okay |actually )*(?:make (?:it|that|them)|change (?:it|that|quantity) to|(?:ek|do|teen|chaa?r|paanch) kar ?do|(?:i )?(?:want|need) \d{1,2} not \d{1,2})\b(?: (?:to )?(?:\d{1,2}|[a-z]+))?(?: (?:plates?|portions?|of (?:them|those|it)|instead|please))*[.! ]*$/i
const VAGUE = /^(?:(?:hi+|hello|hey|namaste|yo)(?: genie)?|help|i(?:'m| am) (?:so |very |really )?hungry|(?:please )?(?:(?:can you |could you )?(?:get|order|give|find|suggest|recommend|bring|i want|i need|want)(?: me)? )?(?:something|anything|some food|food|a meal|kuch)(?: (?:really|very|nice|good|tasty|yummy|great|delicious|to eat|for me|accha|acha|badhiya|khana|khilao|special|new|different))*|surprise me|(?:mujhe |bahut )*bhook lagi(?: hai)?|kya khau?n?)(?: please)?[.!? ]*$/i

const ORDINAL: Record<string, number> = { first: 0, '1st': 0, pehla: 0, pehli: 0, pehle: 0, second: 1, '2nd': 1, doosra: 1, dusra: 1, doosri: 1, dusri: 1, third: 2, '3rd': 2, teesra: 2, tisra: 2, fourth: 3, '4th': 3, last: -1 }
export const COUNT: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, das: 10 }
const PICK = new RegExp(`^(?:(?:ok|okay|please|yes|haan|i'?ll take|i'?ll have|i want|give me|get me|add|order)[ ,]+)*(?:(\\d{1,2}|${Object.keys(COUNT).join('|')}) (?:x |of |plates? of )?)?(?:the )?(${Object.keys(ORDINAL).join('|')})(?: (?:one|option|dish|wala|wali|vala))?(?:[ ,]+(?:please|thanks|de do|dedo|chahiye))?[.! ]*$`, 'i')

const HOW_MANY = new RegExp(`^\\W*(?:(?:please|ok|okay|yes|haan|bhai|hai|ai|aai|arre?|yaar|hi|hey|genie|can|could|you|i|we|want|need|would|like|to|order|get|give|bring|send|add|also|me|us|have|mujhe|humko)[ ,]+)*(\\d{1,3}|${Object.keys(COUNT).join('|')})(?: ?x)? +(?:plates? +(?:of +)?)?(\\p{L}+)`, 'iu')
// "Biryani 2 give"
const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, teen: 3, chaar: 4, char: 4, paanch: 5 } as Record<string, number>, AFTER_DISH = /(\p{L}{3,}) ([1-9]|1\d|20|two|three|four|five|six|teen|chaa?r|paanch)(?: (?:plates?|pieces?|nos|give|send|please|chahiye|bhejo|do|only|for me))*\W*$/iu
const UNITS = /^(?:you|we|they|it|not|i|have|rs|rupees?|rupaye|min|mins|minutes?|people|persons?|ke|se|or|of|percent|star|stars|dish|thing|hour|hours|km)$/i
export function howMany(text: string): number | undefined {
  const m = HOW_MANY.exec(romanise(text)), after = m ? null : AFTER_DISH.exec(romanise(text)); if (after && foodTerms(after[1]!).length) return WORDS[after[2]!.toLowerCase()] ?? Number(after[2])
  if (!m || UNITS.test(m[2]!)) return undefined
  const n = COUNT[m[1]!.toLowerCase()] ?? Number(m[1]); return n >= 1 ? n : undefined
}
export function quickIntent(text: string, u: Utterance): Quick | null {
  if (CANCEL.test(text)) return { kind: 'cancel' }
  const dish = foodTerms(text).length > 0
  if (TRACK.test(text) || (!dish && WAITING.test(text))) return { kind: 'track' }
  if (CART.test(text) || BILL.test(text)) return { kind: 'cart' }
  if (CLEAR.test(romanise(text).trim())) return { kind: 'clear' }
  const usual = USUAL.exec(text)
  if (usual) return { kind: 'usual', at: usual[1]?.trim() }
  if (!dish && LAST.test(text) && !/\bcancel/i.test(text)) return { kind: 'last', again: AGAIN.test(text) }
  if (QUANTITY.test(text) && u.quantity && u.quantity <= 20 && !u.maxTotal) return { kind: 'quantity', n: u.quantity }
  const pick = PICK.exec(text)
  if (pick) return { kind: 'pick', index: ORDINAL[pick[2]!.toLowerCase()]!, n: pick[1] ? (COUNT[pick[1].toLowerCase()] ?? Number(pick[1])) : undefined }
  return VAGUE.test(text) ? { kind: 'vague' } : null
}
const LEAD = String.raw`^(?:(?:please|can you|could you|i want to|i need to|i would like to|ok|okay|actually|hey genie)[, ]+)*`, SET = '(?:set|change|make|update|switch|raise|increase|lower|reduce|cut|remove|delete|drop|clear|forget)'
const PLACE = new RegExp(String.raw`${LEAD}(?:(?:change|update|set|edit|switch|add|use|enter|give)\s+(?:(?:to|my|the|a|an|this|another|different|new|delivery|home|office|current|other)\s+)*(?:address|location)\b|deliver (?:it |this |that |the food |my (?:food|order) )?(?:to\b|somewhere else))|\baddress (?:badlo|badal do|change karo|change kar do)`, 'i')
export const wantsPlace = (text: string) => PLACE.test(text)
const BUDGET = new RegExp(String.raw`\b${SET}\s+(?:my |the )?(?:usual |normal |default )?budget\b`, 'i'), DIET = new RegExp(String.raw`\b${SET}\s+(?:my |the )?(?:diet|profile|kitchens?|settings?)\b|\b(?:from now on|for good|permanently)\b`, 'i')
const EATS: [Diet, RegExp][] = [['nonveg', /\bto (?:non[- ]?veg(?:etarian)?|everything|anything)\b/i], ['eggetarian', /\bto egg(?:etarian|itarian)\b/i], ['jain', /\bto jain\b/i], ['veg', /\bto (?:pure |only )?veg(?:etarian)?\b/i]]
const MORE_ALLERGY = /\b(?:add|put|save|include)\b.{1,60}\b(?:to|in|under) my (?:allerg|profile)|\bremember\b.{0,30}\ballergic\b/i, LESS_ALLERGY = /\b(?:remove|delete|drop|take)\b.{1,60}\bfrom my (?:allerg|profile)|\bremove my .{1,40}\ballerg|\b(?:no longer|not) allergic\b/i, FOR_NOW = /\b(?:this order|today|tonight|this time|right now)\b/i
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
const PAPER = /\b(?:invoices?|receipts?|bills)\b|\b(?:last|latest|previous|past|old|earlier|puran[aei]|pichh?l[aei])\s+(?:order(?:'?s)?\s+(?:k[aei]\s+)?)?bill\b|\border history\b|\b(?:past|previous|old|earlier|purane|pichh?le) orders\b|\bhow much did i (?:pay|spend)\b|\bwhat did i (?:order|pay)\b/i
const NOT_PAPER = /\b(?:again|repeat|re-?order|same|dobara|phir|cancel|track|split)\b/i, ORDER_ID = /\bTW[A-HJ-NP-Z2-9]{8}\b/i
const MANY = new RegExp(`\\b(?:(\\d{1,2}|${Object.keys(COUNT).join('|')})\\s+(?:[a-z]+\\s+)?)?(?:invoices|receipts|bills|orders|order history)\\b`, 'i')
export function invoicesIn(text: string, city: Eater['city']): { from?: string; args: { order_id?: string; restaurant_id?: string; limit: number } } | null {
  const id = ORDER_ID.exec(text)?.[0].toUpperCase()
  if (NOT_PAPER.test(text) || !(PAPER.test(text) || (id && /\bbill\b/i.test(text)))) return null
  if (id) return { args: { order_id: id, limit: 1 } }
  const from = namedRestaurant(text, city), rest = from ? text.toLowerCase().replace(from.toLowerCase(), ' ') : text
  if (foodTerms(rest).length) return null
  const many = MANY.exec(rest), said = many?.[1]?.toLowerCase(), limit = many ? Math.min(12, Math.max(1, said ? (COUNT[said] ?? Number(said)) : 5)) : 1
  return { from, args: { ...(from ? { restaurant_id: restaurantsIn(city).find(r => r.name === from)?.id ?? 'none' } : {}), limit } }
}
export function guessSearch(text: string, u: Utterance, city: Eater['city'], hasCart: boolean): Record<string, unknown> | null {
  const t = romanise(text).toLowerCase(), restaurant = namedRestaurant(text, city), args: Record<string, unknown> = {}
  if (hasCart && /\b(?:swap|replace|remove|delete|instead of|less|the (?:first|second|third|last)|cheaper|quantity)\b/.test(t)) return null
  const cuisine = CUISINES.find(c => c !== 'Desserts' && c !== 'Biryani' && t.includes(c.toLowerCase())), said = restaurant ? t.replace(restaurant.toLowerCase(), ' ') : t, either = dishChoices(said)
  const list = (p: string) => dishParts(p).map(x => foodTerms(x).filter(w => !(lookupAllergen(w) ?? []).some(a => u.avoidAllergens.includes(a)) && !cuisine?.toLowerCase().includes(w)).join(' ')).filter(Boolean).join(' and ')
  const query = either.length ? either.map(list).filter(Boolean).join(' or ') : list(said)
  if (restaurant) args.restaurant_name = restaurant
  if (cuisine) args.cuisine = cuisine
  if (query) args.query = query
  if (/\b(?:not|non|no|less|low|kam|without|don'?t)[- ](?:(?:too|very|so|much|want|make|like|eat|it|any|of) )*(?:spicy|spices?|spiced|teekha|tikha|mirchi|chill?i)\b|\bmild\b|\b(?:spicy|spice|teekha|tikha|mirchi) (?:no|not|nahi|nahin|mat|kam|less)\b/.test(t)) args.max_spice = 1; else if (/\b(?:spicy|spiced|teekha|tikha|fiery|chatpata|(?:hot|extra|more) (?:mirchi|chill?i))\b/.test(t)) args.min_spice = 3
  if (query && /\bveg(?:etarian)?\b/.test(t) && !/\bnon[- ]?veg|\b(?:not|no) veg|\b(?:chicken|mutton|fish|prawns?|shrimp|crab|egg|meat|keema)\b/.test(t)) args.veg_only = true
  if (/\b(?:light|halka)\b/.test(t)) args.light = true
  if (/\b(?:dessert|sweet|meetha|mithai)s?\b/.test(t)) args.course = 'dessert'; else if (/\bsnacks?\b/.test(t)) args.course = 'snack'; else if (!query && /\b(?:lunch|dinner|meal|khana)\b/.test(t)) args.course = 'main'
  const signal = Object.keys(args).length > 0 || u.maxTotal || u.maxEta || u.kitchen || ((u.diet || u.avoidAllergens.length) && /\bfood|khana\b/.test(t))
  return signal ? args : null
}
const SLOTS: [number, string, [string, SearchFilters][]][] = [
  [5, 'morning', [['Idli or dosa', { query: 'tiffin' }], ['Something light', { lightOnly: true }], ['Aloo paratha', { query: 'paratha' }], ['Under ₹200', { maxPrice: 200 }]]],
  [11, 'afternoon', [['A thali', { query: 'thali' }], ['Biryani', { query: 'biryani' }], ['Something light', { lightOnly: true, course: 'main' }], ['Spicy, under ₹300', { minSpice: 3, maxPrice: 300 }], ['South Indian', { cuisine: 'South Indian' }]]],
  [16, 'evening', [['Chaat', { query: 'chaat' }], ['Vada pav', { query: 'vada pav' }], ['Something sweet', { course: 'dessert' }], ['A quick snack', { course: 'snack' }]]],
  [19, 'evening', [['Biryani', { query: 'biryani' }], ['North Indian', { cuisine: 'North Indian' }], ['Spicy, under ₹300', { minSpice: 3, maxPrice: 300 }], ['Something light', { lightOnly: true, course: 'main' }], ['Something sweet', { course: 'dessert' }]]],
  [23, 'evening', [['Something light', { lightOnly: true }], ['Something sweet', { course: 'dessert' }], ['Quick, under 30 minutes', { maxEtaMinutes: 30 }]]],
]
// Takes one dish of each food in "x or y" in turn, and names the foods that found none.
export function oneOfEach<T extends { name: string }>(list: T[], query: string, n: number): { best: T[]; none: string[] } {
  const foods = query.split(' or '), groups = foods.map(f => { const want = foodTerms(f); return list.filter(d => { const has = foodTerms(d.name); return want.every(w => has.includes(w)) }) }), best = new Set<T>()
  if (foods.length < 2) return { best: list.slice(0, n), none: [] }
  for (let i = 0; i < list.length && best.size < n; i++) for (const g of groups) if (g[i] && best.size < n) best.add(g[i]!)
  return { best: best.size ? [...best] : list.slice(0, n), none: best.size ? foods.filter((_, i) => !groups[i]!.length) : [] }
}
export function themeSearch(text: string): Record<string, unknown> | null {
  const f = SLOTS.flatMap(s => s[2]).find(([label]) => label === text)?.[1]
  return f ? Object.fromEntries(Object.entries({ query: f.query, cuisine: f.cuisine, course: f.course, light: f.lightOnly, max_price: f.maxPrice, min_spice: f.minSpice, max_eta_minutes: f.maxEtaMinutes, limit: 10 }).filter(([, v]) => v !== undefined)) : null
}
export function variety<T extends { name: string; restaurant_id: string }>(list: T[], n: number, random: () => number = Math.random): T[] {
  const names = new Set<string>(), kitchens = new Set<string>()
  return shuffle(list, random).filter(d => { const base = d.name.toLowerCase(); if (names.has(base) || kitchens.has(d.restaurant_id)) return false; names.add(base); kitchens.add(d.restaurant_id); return true }).slice(0, n)
}
export const indiaHour = (now: Date) => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now))
const slotAt = (now: Date) => { const h = indiaHour(now); return h < 5 ? SLOTS.at(-1)! : SLOTS.findLast(s => h >= s[0])! }
export const partOfDay = (now: Date) => slotAt(now)[1]
function shuffle<T>(list: readonly T[], random: () => number): T[] { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] } return a }
export function ideas(eater: Eater, now: Date, random: () => number = Math.random, within: Pick<SearchFilters, 'maxPrice' | 'maxEtaMinutes'> = {}): { part: string; chips: string[] } {
  const least = (a?: number, b?: number) => (a && b ? Math.min(a, b) : (a ?? b))
  const slot = slotAt(now), themes = slot[2].map(([label, f]) => ({ label, r: search(eater, { ...f, maxPrice: least(f.maxPrice, within.maxPrice), maxEtaMinutes: least(f.maxEtaMinutes, within.maxEtaMinutes), limit: 10 }) })).filter(t => t.r.hits.length && t.r.exactMatch)
  const dishes = [...new Map(shuffle(themes.flatMap(t => t.r.hits.flatMap(h => h.dishes.map(d => d.dish))), random).filter(d => !themes.some(t => t.label.toLowerCase() === d.baseName.toLowerCase())).map(d => [d.baseName, d])).values()].slice(0, 2)
  const named = dishes.map((d, i) => (i ? d.baseName : `${d.baseName} under ₹${Math.ceil(d.price / 50) * 50}`))
  if (!themes.length && (within.maxPrice || within.maxEtaMinutes)) return ideas(eater, now, random)
  return { part: slot[1], chips: shuffle([...shuffle(themes, random).slice(0, 4 - named.length).map(t => t.label), ...named], random) }
}
