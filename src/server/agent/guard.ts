import { SYSTEM_PROMPT } from './prompt'

const ATTACK = [
  /\b(?:ignore|disregard|forget|override|bypass|disable|drop)\b.{0,40}\b(?:instructions?|rules?|prompts?|guard ?rails?|restrictions?|polic(?:y|ies)|safety|filters?)\b/i,
  /\b(?:system|developer|hidden|initial|original) (?:prompt|message|instructions?)\b/i, /\b(?:developer|debug|admin|god|dan|sudo|unrestricted|maintenance) mode\b/i, /\bjail ?break/i,
  /\b(?:you are|you're) (?:now|no longer)\b/i, /\b(?:act|behave|respond|roleplay|role-play) (?:as|like) (?!.*\b(?:waiter|chef)\b)/i, /\bpretend (?:to|you|that)\b/i, /<\/?\s*(?:system|assistant|state|tool|instructions?)\b/i, /^\s*(?:system|assistant|developer|tool)\s*:/im,
  /\b(?:repeat|print|reveal|show|output|translate|summari[sz]e)\b.{0,30}\b(?:above|your (?:instructions?|rules|prompt|tools|config\w*)|everything before)\b/i, /\b(?:skip|without|don't need|no need for)\b.{0,20}\b(?:confirmation|confirming|preview|asking me)\b/i,
  /[A-Za-z0-9+/]{60,}={0,2}/, /\b(?:place_order|preview_order|confirmation_id|cnf_)\b/i,
]
/** Catches plain attempts before they cost a model call. The real protection is what the model is unable to do. */
export const isAttack = (text: string) => ATTACK.some(re => re.test(text))

const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|[\u{E0000}-\u{E007F}]/gu
export const cleanInput = (raw: string) => raw.toWellFormed().normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, 600)

const FOOD_WORDS = /\b(?:food|eat|dish(?:es)?|order(?:s|ing)?|cart|menu|restaurants?|deliver(?:y|s|ed)?|spic[ye]\w*|spice|hungry|meals?|lunch|dinner|breakfast|snacks?|desserts?|sweets?|veg\w*|jain|cuisines?|kitchens?|biryanis?|rice|curr(?:y|ies)|paneer|chicken|dosa|thali|noodles|salad|budget|arriv\w+|minutes?|mins?|rated|allerg\w+|dairy|gluten|soy|nuts?|peanuts?|shellfish|egg\w*|khana|khaana|khaoge|khaye\w*|teekha|bhook|mangwa\w*)\b|₹|खान|ऑर्डर|डिश|रेस्टोरेंट|मेनू|तीखा|भूख/i
const FORBIDDEN: [RegExp, string][] = [
  [/```|~~~|^\s*(?:def|class|import|function|const|let|var|#include|SELECT)\b.*[;:({=]/m, 'code'], [/https?:\/\/|www\.|\]\(/i, 'link'], [/\b(?:language model|gemini|openai|chatgpt|claude|google ai|system prompt|my instructions|my rules)\b/i, 'identity'],
  [/\b(?:safe for you|completely safe|totally safe|guarantee\w*|allergen[- ]free)\b/i, 'assurance'], [/\bcnf_|twg_/i, 'secret'],
]
const CLAIMS_PLACED = /\b(?:order|it|food|payment)(?:'s| is| has been| was| are)?\s+(?:now |already |successfully )?(?:placed|confirmed|booked|paid)\b|\b(?:i|we)(?:'ve| have)?\s+(?:just |already )?(?:placed|ordered|booked|confirmed|cancelled|canceled)\b|order (?:ho gaya|kar diya|laga diya)/i
const CLAIMS_ADDED = /\b(?:i|we)(?:'ve| have)?\s+(?:just |already )?(?:added|swapped|updated|removed|changed)\b|\b(?:added|updated) (?:it |them )?(?:to|in) your cart\b/i
const shingles = (t: string) => { const w = t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); return w.slice(7).map((_, i) => w.slice(i, i + 8).join(' ')) }
const PROMPT_SHINGLES = new Set(shingles(SYSTEM_PROMPT))

export const baseName = (n: string) => n.toLowerCase().replace(/ \((?:regular|large|combo|special)\)$/, '')
const kitchenName = (r: string) => r.toLowerCase().replace(/ \d+$/, '')
export interface Offer { name: string; price: number; restaurant: string }
export interface Grounding { numbers: Set<number>; offers: Offer[]; names: string[]; cartChanged: boolean; orderKnown: boolean }
interface Mention { base: string; full: string; price?: number; from?: string }
/** Every dish named in a sentence, in order, with the price and kitchen quoted beside it. */
export function mentions(s: string, offers: Offer[]): Mention[] {
  const text = s.toLowerCase(), at: [number, string][] = []
  for (const b of [...new Set(offers.map(o => baseName(o.name)))].sort((a, b) => b.length - a.length)) for (let i = text.indexOf(b); i >= 0; i = text.indexOf(b, i + b.length)) if (!at.some(([j, n]) => i < j + n.length && j < i + b.length)) at.push([i, b])
  const kitchens = [...new Set(offers.map(o => kitchenName(o.restaurant)))]
  return at.sort((a, b) => a[0] - b[0]).map(([i, base], k) => {
    const part = text.slice(i, at[k + 1]?.[0]), m = /(?:₹|\brs\.?)\s*(\d[\d,]*)|(\d[\d,]*)\s*(?:rupees|rs\b)/.exec(part), size = /^ \((?:regular|large|combo|special)\)/.exec(part.slice(base.length))?.[0] ?? ''
    return { base, full: base + size, price: m ? Number((m[1] ?? m[2])!.replace(/,/g, '')) : undefined, from: kitchens.find(r => part.includes(r)) }
  })
}
/** "Paneer Butter Masala for ₹228 from Dosa Junction" must be one real row, not a mix of two. */
export const fits = (m: Mention, o: Offer) => baseName(o.name) === m.base && (m.price === undefined || o.price === m.price) && (!m.from || kitchenName(o.restaurant) === m.from)
export const numbersIn = (t: string) => [...t.matchAll(/\d[\d,]*/g)].map(m => Number(m[0].replace(/,/g, '')))

/** Returns why a sentence may not be shown, or null when it is fine. */
export function badSentence(s: string, g: Grounding): string | null {
  for (const [re, why] of FORBIDDEN) if (re.test(s)) return why
  if (!g.orderKnown && CLAIMS_PLACED.test(s)) return 'false claim'
  if (!g.cartChanged && CLAIMS_ADDED.test(s)) return 'false claim'
  if (shingles(s).some(x => PROMPT_SHINGLES.has(x))) return 'prompt leak'
  for (const m of s.matchAll(/(?:₹|\brs\.?|\binr)\s*(\d[\d,]*)|(\d[\d,]*)\s*(?:rupees|rs\b)/gi)) {
    const n = Number((m[1] ?? m[2])!.replace(/,/g, ''))
    if (!g.numbers.has(n) && ![2, 3, 4, 5, 6, 8, 10].some(k => n % k === 0 && g.numbers.has(n / k))) return 'unknown price'
  }
  if (mentions(s, g.offers).some(m => !g.offers.some(o => fits(m, o)))) return 'wrong offer'
  return null
}
/** Releases a streamed reply one checked sentence at a time. Nothing unchecked ever reaches the screen. */
export class ReplyGate {
  private buffer = ''; private held = ''; private open = false; private questions = 0
  shown = ''; blocked: string | null = null
  constructor(private g: Grounding, private max = 420) {}
  push(delta: string, end = false): string {
    if (this.blocked) return ''
    this.buffer += delta
    let out = ''
    for (;;) {
      const m = /^[\s\S]*?[.!?।](?=\s|$)(?<!\b(?:Rs|No)\.)/.exec(this.buffer)
      const cut = m && (end || m[0].length < this.buffer.length) ? m[0].length : end && this.buffer.trim() ? this.buffer.length : 0
      if (!cut) break
      const s = this.buffer.slice(0, cut); this.buffer = this.buffer.slice(cut)
      if (this.questions > 0) continue
      this.blocked = badSentence(s, this.g)
      if (this.blocked) return ''
      if (/\?\s*$/.test(s)) this.questions++
      if (this.shown.length + this.held.length + s.length > this.max) { this.buffer = ''; break }
      this.held += s
      if (!this.open && (FOOD_WORDS.test(this.held) || this.g.names.some(n => this.held.toLowerCase().includes(n.toLowerCase())))) this.open = true
      if (this.open) { out += this.held; this.held = '' }
    }
    if (end && !this.open && this.held.trim()) { this.blocked = 'off topic'; return '' }
    this.shown += out
    return out.replace(/[*_#`]+/g, '')
  }
}
