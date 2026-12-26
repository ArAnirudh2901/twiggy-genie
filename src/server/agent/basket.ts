import { lookupAllergen } from '@/domain/allergens'
import { dishes } from '@/domain/catalog'
import { foodTerms, search } from '@/domain/search'
import { readUtterance } from '@/domain/utterance'
import type { Dish, Eater } from '@/domain/types'
import { lessAllergies, TAKES_AWAY, TASTE, unlisted } from './edit'
import { COUNT } from './quick'

export interface Line { dish: Dish; quantity: number }
export interface Basket { here: Line[]; others: Line[][]; missing: string[]; unsold: string[] }
interface Part { words: string[]; quantity?: number }

const GIVE = 'mangwa|manga|bhej|kar|de|laga|dila|bana|khila|la', NUMBER = `\\d{1,3}|${Object.keys(COUNT).join('|')}`
const LIMITS = /\b(?:(?:and |but )?(?:keep|make) (?:it|this|everything|the total) )?(?:under|below|less than|up ?to|max(?:imum)?|budget(?: of| is)?)\s*(?:₹|rs\.?)?\s*\d[\d,]*\s*(?:rs\b|rupees?|rupaye|bucks|min(?:ute)?s?\b)?|\b(?:in|within)\s*\d+\s*min(?:ute)?s?\b|(?:₹|rs\.?)?\s*\d[\d,]*\s*(?:rs|rupees?|rupaye|min(?:ute)?s?)?\s*(?:ke andar|se kam|tak)\b(?: mein)?/gi
const NEXT = new RegExp(`(?<!\\b(?:${GIVE})) (?=(?:${NUMBER}) \\p{L})`, 'u'), JOINS = /\s*(?:[,;&+।]|\.(?!\d)|\b(?:and|aur|plus|then|phir)\b)\s*/
const FILL = new Set('any anything whatever either fine eat eating having wanting am is are bro sir only please pls ok okay bhai bhaiya yaar arre arey hi hey hello genie i we want need would d ll m like to wanna order get give bring send add also me us my for mujhe humko hume hamein a an the some of x plate plates portion portions piece pieces serving servings chahiye chaiye chahie mangwa mangwao mangwana mangwado manga bhej bhejo bhejna de dena dedo dijiye kar karo kardo karna karwa do jaldi fast quickly now abhi um umm uh uhh hmm hm ah er so thanks thank you can could may have let lets take will just ko ke liye laga lagao lao la dila bana bhi too hai hain mera mere'.split(' '))
const wordsOf = (s: string) => s.match(/[a-z]+|\d+/g) ?? []
const canon = (w: string) => foodTerms(w)[0] ?? w.replace(/s$/, '')
const nameOf = new Map<string, Set<string>>()
const namesIn = (d: Dish) => { let n = nameOf.get(d.name); if (!n) nameOf.set(d.name, n = new Set(wordsOf(d.name.toLowerCase()).map(canon))); return n }
const fits = (p: Part, d: Dish) => p.words.every(w => namesIn(d).has(canon(w)))
const exact = (p: Part, d: Dish) => { const said = p.words.map(canon); return wordsOf(d.baseName.toLowerCase()).every(w => said.includes(canon(w))) }

function readPart(raw: string): Part {
  const all = wordsOf(raw), at = all.findIndex((w, i) => /^\d/.test(w) || (Object.hasOwn(COUNT, w) && (w !== 'do' || (i < all.length - 1 && !new RegExp(`^(?:${GIVE})$`).test(all[i - 1] ?? '')))))
  return { words: all.filter((w, i) => i !== at && !FILL.has(w)), quantity: at < 0 ? undefined : (COUNT[all[at]!] ?? Number(all[at])) }
}
// Returns null when any part is more than an amount and a dish, so the model reads that sentence.
function partsOf(text: string): Part[] | null {
  const t = lessAllergies(text).replace(LIMITS, ' ').replace(/\s+/g, ' ')
  if (/\?/.test(t) || TAKES_AWAY.test(t)) return null
  const out: Part[] = []
  for (const raw of t.split(JOINS).flatMap(p => p.trim().split(NEXT))) {
    const p = readPart(raw), before = out.at(-1)
    if (p.words.length) out.push(p); else if (p.quantity !== undefined && before && before.quantity === undefined) before.quantity = p.quantity
  }
  return out
}
// Only a dish or a taste, with nothing else in the sentence for a model to understand.
export const plainAsk = (text: string) => { const p = partsOf(text); return p?.length === 1 && p[0]!.quantity === undefined && p[0]!.words.every(w => w === 'veg' || foodTerms(w).length > 0 || TASTE.has(w)) }
// "A paneer biryani or ek masala dosa": only foods to choose from, one of each.
export const plainEither = (text: string) => { const p = lessAllergies(text).replace(LIMITS, ' ').split(/\s*(?:[\/,]|\b(?:or|ya)\b)\s*/).filter(x => x.trim()).map(readPart); return p.length > 1 && p.every(x => (x.quantity ?? 1) === 1 && x.words.length > 0 && x.words.every(w => foodTerms(w).length > 0 || TASTE.has(w))) }
const RULE = new Set('jain veg vegetarian vegan eggetarian pure only free food khana'.split(' '))
// "Jain food, gluten free" names no dish, only rules that the search already applies.
export const onlyRules = (text: string) => { const p = partsOf(text); return !!p?.length && (!/veg/i.test(text) || !!readUtterance(text).diet) && p.some(x => x.words.some(w => !/^(?:food|khana|only)$/.test(w))) && p.every(x => x.quantity === undefined && x.words.every(w => RULE.has(w) || !!lookupAllergen(w))) }
export function basket(text: string, eater: Eater, o: { kitchen?: string | null; maxPrice?: number; maxEta?: number | null; thrifty?: boolean; single?: boolean } = {}): Basket | null {
  const parts = partsOf(text)
  if (!parts || parts.length < (o.single ? 1 : 2)) return null
  const missing: string[] = [], unsold: string[] = [], open: { quantity: number; at: Map<string, Dish> }[] = []
  for (const p of parts) {
    const known = dishes.some(d => fits(p, d))
    if (!known) { const [food] = unlisted(p.words.join(' ')); if (!food) return null; unsold.push(food); continue }
    const found = search(eater, { query: p.words.join(' '), limit: 200, dishesPerRestaurant: 50, maxPrice: o.maxPrice, maxEtaMinutes: o.maxEta ?? undefined }).hits.flatMap(h => h.dishes.map(d => d.dish)).filter(d => fits(p, d))
    const same = found.filter(d => exact(p, d)), kinds = (l: Dish[]) => new Set(l.map(d => d.baseName)).size
    // "Biryani" may pick a biryani, but "paneer" alone must not pick a salad.
    const pick = same.length ? same : kinds(found) > 1 ? found.filter(d => p.words.map(canon).includes(canon(d.baseName.toLowerCase().split(' ').at(-1)!))) : found
    if (!found.length) { missing.push(p.words.join(' ')); continue }
    if (!pick.length || kinds(pick) > 3) return null
    const at = new Map<string, Dish>()
    for (const d of pick) { const now = at.get(d.restaurantId); if (!now || (o.thrifty && d.price < now.price)) at.set(d.restaurantId, d) }
    open.push({ quantity: p.quantity ?? 1, at })
  }
  if (!open.length) return o.single ? { here: [], others: [], missing, unsold } : null
  const groups: Line[][] = []
  const take = (kitchen: string) => {
    const lines: Line[] = []
    for (let i = open.length - 1; i >= 0; i--) { const dish = open[i]!.at.get(kitchen); if (!dish) continue; const twin = lines.find(l => l.dish.id === dish.id); if (twin) twin.quantity += open[i]!.quantity; else lines.unshift({ dish, quantity: open[i]!.quantity }); open.splice(i, 1) }
    return lines
  }
  const here = o.kitchen ? take(o.kitchen) : []
  while (open.length) {
    const count = new Map<string, number>(); for (const l of open) for (const k of l.at.keys()) count.set(k, (count.get(k) ?? 0) + 1)
    groups.push(take([...count].reduce((a, b) => (b[1] > a[1] ? b : a))[0]))
  }
  return o.kitchen ? { here, others: groups, missing, unsold } : { here: groups[0]!, others: groups.slice(1), missing, unsold }
}
