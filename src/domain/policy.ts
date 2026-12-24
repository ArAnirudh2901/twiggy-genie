import { impliedAllergens } from './allergens'
import { ALLERGENS, KITCHENS, type Allergen, type Diet, type Dish, type FoodRules, type Kitchen } from './types'

export const SECOND_CONFIRM_ABOVE = 2000
export const MAX_QTY = 20

export interface Violation { code: 'ALLERGEN' | 'DIET'; message: string; allergens?: string[] }
const isKnown = (a: string): a is Allergen => (ALLERGENS as readonly string[]).includes(a)

export const unverifiable = (allergens: readonly string[]) => allergens.filter(a => !isKnown(a))
const label = (a: string) => a.replace('_', ' ')

/** The one place that decides whether a person may be served a dish. Every write path calls it. */
export function violations(dish: Pick<Dish, 'name' | 'allergens' | 'vegType' | 'jainFriendly'>, rules: FoodRules): Violation[] {
  const out: Violation[] = []
  const has = new Set<string>([...dish.allergens, ...impliedAllergens(dish.name)])
  const hit = rules.allergens.filter(a => has.has(a) || (!isKnown(a) && dish.name.toLowerCase().includes(a)))
  if (hit.length) out.push({ code: 'ALLERGEN', allergens: hit, message: `${dish.name} contains ${hit.map(label).join(' and ')}, which this user must avoid.` })
  if (rules.diet === 'jain' && !(dish.vegType === 'veg' && dish.jainFriendly)) out.push({ code: 'DIET', message: `${dish.name} is not Jain-friendly.` })
  else if (rules.diet === 'veg' && dish.vegType !== 'veg') out.push({ code: 'DIET', message: `${dish.name} is not vegetarian${dish.vegType === 'egg' ? ' (it contains egg)' : ''}.` })
  else if (rules.diet === 'eggetarian' && dish.vegType === 'nonveg') out.push({ code: 'DIET', message: `${dish.name} contains meat or fish.` })
  return out
}
const STRICTNESS: Record<Diet, number> = { nonveg: 0, eggetarian: 1, veg: 2, jain: 3 }
/** Chat can only make the rules stricter. Loosening them needs a profile change by the user. */
export const stricter = (a: Diet, b?: Diet | null): Diet => (b && STRICTNESS[b] > STRICTNESS[a] ? b : a)

export const stricterKitchen = (a: Kitchen, b?: Kitchen | null): Kitchen => (b && KITCHENS.indexOf(b) > KITCHENS.indexOf(a) ? b : a)

export type StepUpReason = 'ABOVE_2000' | 'OVER_BUDGET'
/** The ₹2,000 check uses the price before any discount, so an offer can never remove the second question. */
export const stepUpReasons = (total: number, budget: number | null, listPrice = total): StepUpReason[] => [
  ...(listPrice > SECOND_CONFIRM_ABOVE ? (['ABOVE_2000'] as const) : []), ...(budget !== null && total > budget ? (['OVER_BUDGET'] as const) : []),
]
