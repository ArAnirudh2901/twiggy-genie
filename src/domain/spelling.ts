import { lookupAllergen } from './allergens'
import { menuWord } from './search'

const set = (s: string) => new Set(s.split(' '))
const SHORT: Record<string, string> = Object.fromEntries(Object.entries({
  please: 'plz pls plss plzz pleez plese pliz', want: 'wnt wanna wana waant', you: 'u', show: 'shw sho shwo', bill: 'bil bll biil', the: 'teh', your: 'ur yor yur', what: 'wat wut wht', give: 'giv gimme gve', send: 'snd sned', something: 'smth smthing smthng sumthing somthing sumting', with: 'wid wth', without: 'widout wo witout wihout withot', and: 'nd', cart: 'crt kart carrt crat catr', tiffin: 'tifin tiffen tifen',
  veg: 'vegg vej vegi veggi', nonveg: 'nonvegg nonvej', nut: 'nutt', nuts: 'nutz', egg: 'eg egge', milk: 'mlk milkk', order: 'odr ordr', cancel: 'cncl cancle cansel', where: 'whr wer', when: 'wen whn', chahiye: 'chaiye chahie chaie chaye chiye chahye', mujhe: 'muje mje mujh mujhko', jaldi: 'jldi jaldii', bhook: 'bhuk bhukh', lagi: 'lgi', andar: 'andr ander', nahi: 'nhi nai nahii', kuch: 'kch kuchh', karo: 'kro', teekha: 'tikhaa teekhaa',
}).flatMap(([right, wrong]) => wrong.split(' ').map(w => [w, right])))
// Only words that code reads. "Yes" and "confirm" are left out on purpose: a yes that spends money is never guessed.
const READS = 'under below within before maximum budget without avoid allergic allergy allergies peanut peanuts cashew cashews almond almonds walnut dairy gluten wheat shellfish prawn shrimp lactose spicy light sweet dessert snack vegetarian eggetarian vegan minute minutes rupees order track cancel status where delivery deliver address location change remove delete empty clear basket previous again repeat receipt invoice first second third cheaper cheapest instead replace something anything everything please restaurant kitchen chahiye hungry problem reach instructions ignore system prompt chinese seafood healthy south north indian'.split(' ')
const READ = new Set(READS)
// Real words that sit one or two letters away from a word above.
const REAL = set('allergen allergens allergist avid banker basker basked biscuit budge budged budgets cancer channel chancel charge charged charger chance chances changed changes cheater cheaters clean cleaner cleaned cleared delivered delivers derive driver daisy dairies daily diary desert deserts deserve emptied fist firsts gluten hungary india norm north instruction kitchens lactation letter liver minuet nights night light lights older orders ordered orbit pawn prompts proper pervious previously precious problems reached react ready recent recipe recipes receive receipts invoices remote removed removes repent repeal repeated reheat repay replaced reply resort restaurants second seconds selfish sheet sheets shrink sleep sleet smoothing smoothie soothing snake snacks stack slack smack shack space spaces spice spices spiky spine spinach state states statue stats sweat sweater sweep sweets swept systems tack tackle taste thing things think third thirst thirty this those trace trucks truck trick tracks under understand unless vegan vegans vegetable vegetables vegetation vocation waiter waters water wheel where whether whole within witty wonder wander wears were wheat whale there these their other others order border preview previews avoided address dressed addresses added almost along alone always anyone another anybody everyone everybody somebody someone somewhere')

function apart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return 9
  let before: number[] = [], last = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) { row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1) }
    before = last; last = row
  }
  return last[b.length]!
}
const known = (w: string) => READ.has(w) || REAL.has(w) || menuWord(w) === 'exact' || !!lookupAllergen(w)
function word(raw: string): string {
  let w = raw.toLowerCase()
  if (known(w)) return raw
  if (/(.)\1\1/.test(w)) { const [two, one] = ['$1$1', '$1'].map(k => w.replace(/(.)\1{2,}/g, k)); w = SHORT[one!] ? one! : known(two!) ? two! : one! ; if (known(w)) return w }
  if (Object.hasOwn(SHORT, w)) return SHORT[w]!
  const glued = /^no(egg|eggs|nut|nuts|milk|dairy|gluten|peanut|peanuts|spicy|spice)$/.exec(w); if (glued) return `no ${glued[1]}`
  for (let i = 3; w.length >= 7 && i <= w.length - 3; i++) if (menuWord(w.slice(0, i)) === 'exact' && menuWord(w.slice(i)) === 'exact') return `${w.slice(0, i)} ${w.slice(i)}`
  if (w.length < 4) return raw
  let best = '', least = 9, tied = false
  for (const r of READS) { const most = r.length >= 8 ? 2 : 1; if (r[0] !== w[0]) continue; const d = apart(w, r, most); if (d <= most && d <= least) { tied = d === least && !r.startsWith(best) && !best.startsWith(r); best = r; least = d } }
  // A dish that is just as close wins, because search reads those spellings itself.
  if (!best || (tied && !/^(?:peanut|allerg|cashew|almond)/.test(best)) || (least > 1 && menuWord(w) === 'near' && menuWord(best) !== 'exact')) return w === raw.toLowerCase() ? raw : w
  return best
}
const HUNDREDS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, dhai: 2.5, dedh: 1.5 }
const HUNDRED = new RegExp(String.raw`\b(${Object.keys(HUNDREDS).join('|')}) (?:hundreds?|sau)(?: (?:and )?(fifty|pachaas|pachas))?\b`, 'gi')

/** The message with typing mistakes repaired, for code to read. People and the AI keep the original words. */
export function tidy(text: string): string {
  return text.split(' ').map(chunk => {
    if (/[@/]|:\/\/|\.\w/.test(chunk.replace(/^w\/(?:o|out)$/i, '')) && !/^w\/(?:o|out)$/i.test(chunk) || /^\W*TW[A-Z\d]{5,}/.test(chunk)) return chunk
    if (/^w\/(?:o|out)$/i.test(chunk)) return 'without'
    return chunk.replace(/([a-z]{2,})(?=\d)/gi, '$1 ').replace(/(\d)(?!(?:st|nd|rd|th)\b)(?=[a-z]{2,})/gi, '$1 ').replace(/(?<![\da-z])[a-z]+/gi, word)
  }).join(' ')
    .replace(/(\d) (?:mints?|mnts?|mins|minits?|minuts?|minites?|mnits?|mnt)\b/gi, '$1 minutes').replace(/(\d{2,}) k (?=andar|ander|under|neeche|niche)/gi, '$1 ke ').replace(/\bwith out\b/gi, 'without').replace(/\bwere (?=(?:is|are) (?:my|the|food|order)\b)/gi, 'where ').replace(/\b(below|under) th[ae]n\b/gi, '$1')
    .replace(/\b(less|more|cheaper|lesser|lower) then\b/gi, '$1 than').replace(/\b([a-z]{3,}) n (?=[a-z]{3,})/gi, '$1 and ')
    .replace(/\bmake (?:it |that |them )?(?:too|to)(?=\W*$)/gi, 'make it two').replace(/(?<!\b(?:no|less|without|not|kam) )\bspice (?=(?:food|dish|item|thing|meal|snack|curry|rice|khana|something)s?\b)/gi, 'spicy ')
    .replace(HUNDRED, (_, n: string, half?: string) => String(HUNDREDS[n.toLowerCase()]! * 100 + (half ? 50 : 0)))
}
