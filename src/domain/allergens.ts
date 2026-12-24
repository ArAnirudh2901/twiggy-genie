import type { Allergen } from './types'

const WORDS: Record<string, Allergen[]> = {
  peanut: ['peanut'], groundnut: ['peanut'], moongphali: ['peanut'], mungfali: ['peanut'], moongfali: ['peanut'],
  nut: ['peanut', 'tree_nut'], 'tree nut': ['tree_nut'], tree_nut: ['tree_nut'], treenut: ['tree_nut'], cashew: ['tree_nut'], kaju: ['tree_nut'],
  almond: ['tree_nut'], badam: ['tree_nut'], walnut: ['tree_nut'], pistachio: ['tree_nut'], pista: ['tree_nut'],
  dairy: ['dairy'], milk: ['dairy'], lactose: ['dairy'], doodh: ['dairy'],
  gluten: ['gluten'], wheat: ['gluten'], maida: ['gluten'], atta: ['gluten'],
  soy: ['soy'], soya: ['soy'], soybean: ['soy'], egg: ['egg'], anda: ['egg'], ande: ['egg'],
  shellfish: ['shellfish'], prawn: ['shellfish'], shrimp: ['shellfish'], crab: ['shellfish'], jhinga: ['shellfish'], lobster: ['shellfish'],
}
const clean = (s: string) => s.toLowerCase().replace(/[-\s]+/g, ' ').replace(/[^\p{L}\p{N}_ ]/gu, '').trim()
const singular = (s: string) => (s.length > 3 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s)

export function lookupAllergen(word: string): Allergen[] | undefined {
  const w = clean(word)
  return WORDS[w] ?? WORDS[singular(w)] ?? WORDS[w.replace(/ /g, '_')]
}
/** Unknown words are kept, never dropped: the policy then matches them against dish names and warns. */
export function normaliseAllergens(input: readonly string[]): string[] {
  const out = new Set<string>()
  for (const raw of input) {
    const word = clean(raw).slice(0, 40)
    if (!word || ['none', 'no', 'nil', 'na', 'nothing'].includes(word)) continue
    for (const a of lookupAllergen(word) ?? [singular(word)]) out.add(a)
  }
  return [...out].sort()
}
const IMPLIED: [RegExp, Allergen][] = [
  [/\b(peanut|groundnut)/i, 'peanut'], [/\b(cashew|almond|kaju|badam|pista|walnut)/i, 'tree_nut'], [/\b(paneer|cheese|custard|rasmalai|butter|kheer|lassi)\b/i, 'dairy'],
  [/\b(prawn|shrimp|crab|lobster)/i, 'shellfish'], [/\begg\b/i, 'egg'], [/\b(soy|soya)\b/i, 'soy'], [/\b(naan|roti|paratha|bhature|pav|noodles?)\b/i, 'gluten'],
]
/** Second line of defence if a restaurant forgets to declare an allergen its own dish name gives away. */
export const impliedAllergens = (dishName: string) => IMPLIED.filter(([re]) => re.test(dishName)).map(([, a]) => a)
