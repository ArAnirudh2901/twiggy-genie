import { lookupAllergen } from './allergens'
import type { Diet, Kitchen } from './types'

export interface Utterance { maxTotal?: number; maxEta?: number; avoidAllergens: string[]; diet?: Diet; kitchen?: Kitchen; quantity?: number; affirm: boolean; deny: boolean; perItem: boolean; hinglish: boolean }
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, dozen: 12 }
const AMOUNT = String.raw`(?:₹|rs\.?|inr|rupees?)?\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b)?`, NOT_TIME = String.raw`(?!\s*(?:-|–)?\s*(?:min|mins|minute|minutes|hour|hours|hr|hrs|km|people|person|star|%))(?![\d,.]*\d)`
const BUDGET = [
  new RegExp(String.raw`\b(?:under|below|within|inside|less than|lesser than|upto|up to|max(?:imum)?|at most|not more than|no more than|(?:don'?t|do not|not|never|cannot|can'?t) (?:cross|exceed|go (?:over|above|beyond))|(?:budget|limit)(?: is| of| to| only)*|cheaper than)(?: of| the| only| rs)?\s*:?\s*${AMOUNT}${NOT_TIME}`, 'i'),
  new RegExp(String.raw`${AMOUNT}${NOT_TIME}\s*(?:rs|rupees?|rupaye|bucks)?\s*(?:ke andar|ke under|se kam|tak|max|or less|ke neeche|(?:is )?(?:my |the )?(?:max(?:imum)?|budget|limit)|(?:under|below|inside|less)(?! than|\s*(?:₹|rs)?\s*\d))\b`, 'i'),
  // "In 300 rupees", "I have only 250 rs": these small words mean a price only when a currency is said.
  new RegExp(String.raw`\b(?:in|for|with|have|having|only|just|price|cost|rate)\s+(?:is |of |only |just |should be |around )*(?:(?:₹|rs\.?|inr)\s*(\d[\d,]*)|(\d[\d,]*)\s*(?:rs|rupees?|rupaye|bucks)\b)`, 'i'),
]
const YES = /^(?:yes|yess+|yep|yeah|yup|y|ok|okay|okey|k|sure|confirm(?:ed)?|correct|done|haan?|haa+n?|ha+n? ?ji|ji|theek hai|thik hai|go ahead|do it|go for it|place (?:it|the order|my order|order)|order (?:it|kar ?do|kardo)|book it|kar ?do|kardo|bilkul|please|pl[sz]+|perfect|great|looks good|sounds good|yes confirm|bhai|genie|now|it|the order|and)$/
const NO = /^(?:no|nope|nah|n|nahi+n?|mat karo|rehne do|stop|cancel(?: it| that)?|don'?t(?: order| place it)?|leave it|never ?mind|no thanks|no thank you|ruko|(?:not (?:now|yet)|wait|hold on|later|abhi (?:nahi+n?|mat)|baad (?:me|mein)|(?:let me|i|i'll|i will|i want to|i need to) think)(?: (?:let me|i|i'll|will|first|think|about it|again|more|for now|please|thanks|order|karo|sochne do|karunga|karungi))*)$/

const HINDI = new Set('hai hain kar karo kardo mujhe mera meri kuch chahiye chaiye nahi nahin haan haanji aur andar teekha tikha khana khilao bhook lagi wala wali bhejo dedo jaldi sasta accha acha theek mat bina rupaye kitna kahan abhi yaar bhai'.split(' '))
export const isHinglish = (t: string) => t.split(/[^\p{L}]+/u).filter(w => HINDI.has(w)).length >= (t.trim().split(/\s+/).length < 4 ? 1 : 2)

const DEVANAGARI: [string, string][] = [['ठीक है', 'theek hai'], ['टिफिन', 'tiffin'], ['टिफ़िन', 'tiffin'], ['डब्बा', 'dabba'], ['कार्ट', 'cart'], ['खाली', 'khali'], ['ख़ाली', 'khali'], ['सब', 'sab'], ['कुछ', 'kuch'], ['हटा', 'hata'], ['हटाओ', 'hatao'], ['निकाल', 'nikal'], ['निकालो', 'nikalo'], ['करो', 'karo'], ['या', 'ya'], ['कर दीजिए', 'kar do'], ['कर दो', 'kar do'], ['कर दें', 'kar do'], ['मत करो', 'mat karo'], ['रहने दो', 'rehne do'], ['जी हाँ', 'haan'], ['हाँ', 'haan'], ['हां', 'haan'], ['नहीं', 'nahi'], ['नही', 'nahi'], ['बिना', 'bina'], ['के अंदर', 'ke andar'], ['के अन्दर', 'ke andar'], ['से कम', 'se kam'], ['तक', 'tak'], ['रुपये', 'rupees'], ['रुपए', 'rupees'], ['मिनट', 'min'], ['शाकाहारी', 'shakahari'], ['जैन', 'jain'], ['मूंगफली', 'peanut'], ['मूँगफली', 'peanut'], ['दूध', 'milk'], ['डेयरी', 'dairy'], ['अंडा', 'egg'], ['अंडे', 'egg'], ['ग्लूटेन', 'gluten'], ['गेहूं', 'wheat'], ['सोया', 'soy'], ['झींगा', 'prawn'], ['मेवे', 'nuts'], ['काजू', 'cashew'], ['बादाम', 'almond'], ['एलर्जी', 'allergy'], ['तीखा', 'teekha'], ['मीठा', 'meetha'], ['हल्का', 'halka'], ['खाना', 'khana'], ['बिरयानी', 'biryani'], ['पनीर', 'paneer'], ['चिकन', 'chicken'], ['डोसा', 'dosa'], ['थाली', 'thali'], ['समोसा', 'samosa'], ['चावल', 'rice'], ['और', 'aur'], ['से', 'se'], ['के', 'ke'], ['दो', 'do'], ['एक', 'ek'], ['तीन', 'teen'], ['प्लेट', 'plate']]
// Bada alone means big, so only the dish is corrected.
export const respell = (t: string) => t.replace(/\b[bw]ada (?=pa[vou]\b)/gi, 'vada ')
export const romanise = (t: string) => respell((/[\u0900-\u097F]/.test(t) ? DEVANAGARI.reduce((s, [d, l]) => s.replace(new RegExp(`(?<![\\u0900-\\u097F])${d}(?![\\u0900-\\u097F])`, 'g'), l), t.replace(/[०-९]/g, c => String(c.charCodeAt(0) - 0x966)).normalize('NFC')) : t))

export const isUnfinished = (t: string) => /(?:\b(?:and|aur|plus|with|or|ya|phir|then)|,)[\s.…,]*$/i.test(t)

export function readUtterance(raw: string): Utterance {
  const text = romanise(raw).normalize('NFKC').toLowerCase().replace(/[’`]/g, "'").slice(0, 2000)
  const out: Utterance = { avoidAllergens: [], affirm: false, deny: false, perItem: /\b(?:each|per (?:plate|person|head|dish|item)|a plate|apiece)\b/.test(text), hinglish: isHinglish(text) }
  for (const re of BUDGET) { const m = re.exec(text); if (m) { const n = Math.floor(Number((m[1] ?? m[2]!).replace(/,/g, '')) * (m[1] && m[2] ? 1000 : 1)); if (n > 0 && n < 1e6) { out.maxTotal = n; break } } }
  const t = /(\d{1,3})\s*-?\s*(?:min|mins|minute|minutes)\b/.exec(text)
  if (t) out.maxEta = Number(t[1]); else if (/\bhalf (?:an? )?(?:hour|hr)\b|\baadhe? ghante\b/.test(text)) out.maxEta = 30; else if (/\b(?:in|within|under|inside|max(?:imum)?) (?:an|1|one) (?:hour|hr)\b/.test(text)) out.maxEta = 60

  const tok = text.replace(/tree[- ]nuts?/g, 'tree_nut').split(/[^\p{L}\p{N}_']+/u).filter(Boolean), avoid = new Set<string>()
  const CUE = new Set(['no', 'without', 'avoid', 'bina', 'exclude', 'minus', 'allergic', 'allergy', 'skip', 'intolerant', "can't", 'cant', 'cannot', 'hate', 'not', "don't", 'dont', 'never', 'problem', 'issue', 'reaction', 'sick']), JOIN = new Set(['and', 'or', 'aur', 'ya', 'any', 'to', 'of', 'the', 'nor', 'i', 'am', 'im', "i'm", 'with', 'from'])
  // "Don't put nuts" avoids nuts, but "no nuts, give egg" asks for egg.
  const DOING = new Set(['eat', 'have', 'having', 'put', 'add', 'want', 'give', 'use', 'take', 'get', 'need', 'like', 'contain', 'containing', 'contains', 'eating'])
  const AFTERWARDS = /^(?:i |we )?(?:(?:can't|cant|cannot|don't|dont|do not|never|no|not|makes?|gives?|causes?|is not) (?:eat|take|have|want|like|need|allowed|ok|okay|good|digest|tolerate|me|for)|(?:is )?(?:a )?(?:problem|issue|reaction))\b|^no(?: (?:please|for|ok|thanks|bhai))?$|^not$/
  const AFTER = new Set(['free', 'allergy', 'allergic', 'intolerance', 'intolerant', 'nahi', 'nahin', 'mat', 'bina'])
  tok.forEach((w, i) => {
    const hit = lookupAllergen(w)
    if (!hit) return
    let cued = AFTER.has(tok[i + 1] ?? '') || (['se', 'ke', 'ki'].includes(tok[i + 1] ?? '') && ['allergy', 'allergic', 'bina'].includes(tok[i + 2] ?? '')) || AFTERWARDS.test(tok.slice(i + 1, i + 5).join(' ')), doing = false
    for (let j = i - 1; j >= 0 && j >= i - 8 && !cued; j--) {
      const said = tok[j]!, earlier = tok[j - 1] ?? ''
      if (CUE.has(said)) { cued = !(said === 'allergic' && earlier === 'not') && !(/^(?:problem|issue|reaction)$/.test(said) && /^(?:no|not|any|without)$/.test(earlier)) && !(said === 'not' && /^(?:why|you|if)$/.test(earlier)); break }
      if (DOING.has(said)) doing = true
      else if (lookupAllergen(said) ? doing : !JOIN.has(said)) break
    }
    if (cued) hit.forEach(a => avoid.add(a))
  })
  if (/\bvegan\b/.test(text)) avoid.add('dairy').add('egg')
  out.avoidAllergens = [...avoid].sort()

  if (/\bjain\b/.test(text)) out.diet = 'jain'
  else if (/\beggetarian\b/.test(text)) out.diet = 'eggetarian'
  else if (/\b(?:vegan|shakahari|(?:pure|only|strictly|shudh) veg(?:etarian)?|veg(?:etarian)? only|(?:i am|i'm|im|we are|we're|main|hum)(?: a| pure| strictly)? veg(?:etarian)?|a?\s?vegetarian)\b/.test(text) && !/\bnon[- ]?veg|not (?:a )?veg/.test(text)) out.diet = 'veg'
  else if (/\bveg (?:food|khana|meals?|dish(?:es)?|options?)\b/.test(text) && !/\bnon[- ]?veg|not veg|chicken|mutton|fish|prawn/.test(text)) out.diet = 'veg'

  if (!out.diet && /\b(?:no|not|never|don'?t|do not|without) (?:eat |have |take |want |any )?(?:meat|non[- ]?veg)\b(?! (?:restaurants?|hotels?|kitchens?|places?|outlets?))/.test(text)) out.diet = 'veg'

  const PLACE = '(?:restaurants?|hotels?|kitchens?|places?|outlets?|bhojnalaya)'
  if (/\bany (?:kitchen|restaurant)\b/.test(text)) out.kitchen = 'any'
  else if (new RegExp(`\\b(?:no[- ]meat|meatless|meat[- ]free) ${PLACE}|\\b${PLACE} (?:with|that (?:have|cook|serve|use)) no meat\\b`).test(text)) out.kitchen = 'no_meat'
  else if (new RegExp(`\\b(?:pure|fully|only|strictly|shudh|100%)[- ]veg(?:etarian)?(?: only)? ${PLACE}|(?<!non[- ]?)\\bveg(?:etarian)? ${PLACE} only\\b`).test(text)) out.kitchen = 'pure_veg'

  const q = /\b(?:make (?:it|that|them)|for|x)\s+(\d{1,2}|[a-z]+)\b(?!\s*(?:min|rs|rupee|%))/.exec(text) ?? /\b(\d{1,2})\s*(?:x|plates?|portions?|servings?|log|people|persons?)\b/.exec(text) ?? /\border\s+(\d{1,2}|[a-z]+)\b/.exec(text) ?? /^\s*(ek|do|teen|chaa?r|paanch)\s+(?:kar|plate)/.exec(text)
  const n = q ? (/^\d/.test(q[1]!) ? Number(q[1]) : NUM[q[1]!]) : undefined
  if (n && n > 0) out.quantity = n

  const parts = text.replace(/[.!,?।👍🙏]+/gu, ' , ').split(',').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)
  const whole = (re: RegExp, s: string): boolean => re.test(s) || s.split(' ').some((_, i, a) => i > 0 && re.test(a.slice(0, i).join(' ')) && whole(re, a.slice(i).join(' ')))
  const startsYes = !!parts[0] && !/^(?:please|pls|bhai|genie|now|it|and|the order)$/.test(parts[0])
  out.affirm = parts.length > 0 && startsYes && text.length < 120 && parts.every(p => whole(YES, p))
  out.deny = !out.affirm && parts.length > 0 && parts.every(p => NO.test(p))
  return out
}
