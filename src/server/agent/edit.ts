import { dishes, getDish, menuOf } from '@/domain/catalog'
import { foodTerms } from '@/domain/search'
import type { Dish } from '@/domain/types'
import { romanise } from '@/domain/utterance'

export type Edit = { dishId: string; quantity: number; to?: string }
interface Line { dishId: string; qty: number }

const FILLER = /\b(?:please|ok|okay|actually|can you|could you|now|also|the|my|a|an|one|ones|dish|it|that|this|from|in|cart|order|for me|just|wala|wali|ko|se|do|de|kar|karo)\b/g
const REMOVE = /\b(?:remove|delete|drop|take out|take off|hata(?:o|na)?|nikal(?:o|na)?)\b/, SWAP = /\b(?:swap|replace|exchange|change|badal(?:o|na)?)\b(.*?)\b(?:for|with|to|into)\b(.*)$/
const TIMES = /^\W*(\d{1,2}) ?[x×] (.+?)\W*$/i
const MILDER = /\b(?:less (?:spicy|hot|teekha)|milder|mild|not (?:so |too )?spicy|kam (?:teekha|tikha|spicy))\b/, CHEAPER = /\b(?:cheaper|less expensive|sast[aie])\b/
const wordsOf = (s: string): string[] => s.toLowerCase().match(/[a-z]+/g) ?? []
const left = (s: string) => wordsOf(s.replace(FILLER, ' '))

// Every word must belong to the dish: "remove onions from the biryani" must not delete the biryani.
function meant(rest: string[], items: readonly Line[]): Line | null {
  if (!rest.length) return items.length === 1 ? items[0]! : null
  const hits = items.filter(i => { const name = wordsOf(getDish(i.dishId)!.name); return rest.every(w => name.includes(w) || name.includes(w.replace(/s$/, ''))) })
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
  if (!REMOVE.test(t)) return null
  const item = meant(left(t.replace(REMOVE, ' ')), items)
  return item && { dishId: item.dishId, quantity: 0 }
}

const FOODS = 'lassi haleem pizza burger momo sushi ramen pasta sandwich fries taco shawarma kebab falooda kulfi jalebi rasgulla ladoo halwa kheer chai tea coffee juice milkshake shake coke pepsi brownie cake poha upma uttapam appam roti naan paratha rajma khichdi raita papad soup omelette maggi golgappa samosa kachori pakora dhokla kofta kulcha bhatura pulao korma vindaloo tandoori shrikhand'.split(' ')
const ON_MENU = new Set([...new Set(dishes.map(d => d.baseName))].flatMap(n => foodTerms(n)))
const TAKES_AWAY = /\b(?:no|not|without|bina|nahi|nahin|mat|remove|hata\w*|swap|instead|cancel|or|ya)\b/i
const partsOf = (text: string) => romanise(text).toLowerCase().split(/\s*(?:,|&|\+|\band\b|\baur\b|\bplus\b)\s*/)
const unlisted = (part: string) => (TAKES_AWAY.test(part) ? [] : FOODS.filter(f => !foodTerms(f).length && wordsOf(part).some(w => w === f || w === `${f}s`)).slice(0, 1))
// Splits a list of foods into what some kitchen sells and what none does.
export function notSold(text: string): { rest: string; missing: string[] } {
  const parts = partsOf(text), missing = parts.length > 1 ? [...new Set(parts.flatMap(unlisted))].slice(0, 3) : []
  return { missing, rest: missing.length ? parts.filter(p => !unlisted(p).length).join(' aur ') : text }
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
