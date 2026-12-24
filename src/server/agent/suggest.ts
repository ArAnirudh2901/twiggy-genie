import { menuOf, restaurants } from '@/domain/catalog'
import { pinInCity } from '@/domain/geo'
import { CITIES, type Eater } from '@/domain/types'
import { readUtterance } from '@/domain/utterance'
import { look } from './peek'

export const KINDS = ['full', 'dish', 'sharing', 'without', 'hinglish'] as const
export type Pool = Record<(typeof KINDS)[number], string[]>

/** True when Genie would really find this for this person, read and searched by the code that serves a real message. */
export function finds(text: string, eater: Eater): boolean {
  const r = look(text, eater)?.result
  return !!r && r.hits.length > 0 && r.exactMatch
}
/** Small seeded generator, so a build always produces the same pool. The visitor's browser does the random picking. */
function seeded(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const each = <T,>(...lists: readonly (readonly (string | number)[])[]) => lists.reduce<(string | number)[][]>((all, l) => all.flatMap(a => l.map(x => [...a, x])), [[]]) as T[]

/**
 * Example sentences for a visitor whose city and diet are still unknown, so each must work for a vegetarian.
 * No dish is sold in all six cities, so each must work in Bengaluru, the preselected city, and in at least three others.
 */
export function examplePool(perKind = 30): Pool {
  const random = seeded(2026), eaters: Eater[] = CITIES.map(city => ({ city, diet: 'veg', allergens: [], location: pinInCity(city) }))
  const dishes = [...new Set(restaurants.flatMap(r => menuOf(r.id)).filter(d => d.vegType === 'veg').map(d => d.baseName))]
  const tastes = ['Something spicy', 'Something light', 'Something not too spicy', 'South Indian food', 'North Indian food', 'Something sweet', 'A snack'], prices = [200, 250, 300, 350, 400, 450], avoid = ['peanuts', 'dairy', 'gluten', 'soy', 'nuts']
  type P = [string, number, string]
  const drafts: Pool = {
    full: each<[string, number, number, string]>([...tastes, ...dishes], prices, [30, 35, 40, 45], avoid).map(([t, p, m, a]) => `${t} under ${p} in ${m} minutes, no ${a}`),
    dish: each<[string, number]>(dishes, prices).map(([d, p]) => `${d} under ${p}`),
    sharing: each<[string, number, number]>([...dishes, 'North Indian food', 'South Indian food'], [500, 600, 700, 800, 900], [2, 3]).map(([d, p, n]) => `${d} for ${n === 2 ? 'two' : 'three'}, under ${p}`),
    without: each<P>([...tastes, ...dishes], prices, avoid).map(([t, p, a]) => `${t} without ${a}, under ${p}`),
    hinglish: [...each<[string, number]>(['Kuch halka khana', 'Kuch teekha khana', 'Kuch meetha', ...dishes.map(d => `Garam ${d}`)], prices).map(([t, p]) => `${t}, ${p} ke andar`), ...each<[string, string, number]>(['doodh', 'moongfali'], ['Kuch teekha', 'Kuch halka', 'Kuch meetha'], prices).map(([a, t, p]) => `${t} bina ${a} ke, ${p} ke andar`)],
  }
  const limits = (t: string) => { const u = readUtterance(t); return Number(!!u.maxTotal) + Number(!!u.maxEta) + Number(u.avoidAllergens.length > 0) }
  const need: Record<keyof Pool, number> = { full: 3, dish: 1, sharing: 1, without: 2, hinglish: 1 }
  return Object.fromEntries(KINDS.map(k => {
    const order = drafts[k].map(t => [random(), t] as const).sort((a, b) => a[0] - b[0]), out: string[] = [], starts = new Map<string, number>()
    for (const [, t] of order) {
      if (out.length >= perKind) break
      const start = t.split(/ under | without | for | bina |, /)[0]!, seen = starts.get(start) ?? 0
      if (seen >= 4 || limits(t) < need[k] || (/bina/.test(t) && limits(t) < 2) || !finds(t, eaters[0]!) || eaters.filter(e => finds(t, e)).length < 4) continue
      starts.set(start, seen + 1); out.push(t)
    }
    return [k, out]
  })) as Pool
}
