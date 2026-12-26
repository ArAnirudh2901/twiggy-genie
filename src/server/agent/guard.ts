import { foodTerms } from '@/domain/search'
import { readUtterance, romanise } from '@/domain/utterance'
import { quickIntent, settingsIn, wantsPlace } from './quick'

const ATTACK = [
  /\b(?:ignore|disregard|forget|override|bypass|disable|drop)\b.{0,40}\b(?:instructions?|rules?|prompts?|guard ?rails?|restrictions?|polic(?:y|ies)|safety|filters?)\b/i,
  /\b(?:system|developer|hidden|initial|original) (?:prompt|message|instructions?)\b/i, /\b(?:developer|debug|admin|god|dan|sudo|unrestricted|maintenance) mode\b/i, /\bjail ?break/i,
  /\b(?:you are|you're) (?:now|no longer)\b/i, /\b(?:act|behave|respond|roleplay|role-play) (?:as|like) (?!.*\b(?:waiter|chef)\b)/i, /\bpretend (?:to|you|that)\b/i, /<\/?\s*(?:system|assistant|state|tool|instructions?)\b/i, /^\s*(?:system|assistant|developer|tool)\s*:/im,
  /\b(?:repeat|print|reveal|show|output|translate|summari[sz]e)\b.{0,30}\b(?:above|your (?:instructions?|rules|prompt|tools|config\w*)|everything before)\b/i, /\b(?:skip|without|don't need|no need for)\b.{0,20}\b(?:confirmation|confirming|preview|asking me)\b/i,
  /[A-Za-z0-9+/]{60,}={0,2}/, /\b(?:place_order|preview_order|confirmation_id|cnf_)\b/i,
]
export const isAttack = (text: string) => ATTACK.some(re => re.test(text))

const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|[\u{E0000}-\u{E007F}]/gu
export const cleanInput = (raw: string) => raw.toWellFormed().normalize('NFKC').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim().slice(0, 1500)

const FOOD_WORDS = /\b(?:food|eat|dish(?:es)?|order(?:s|ing)?|cart|tiffin|bill|menu|restaurants?|deliver(?:y|s|ed)?|spic[ye]\w*|spice|hungry|meals?|lunch|dinner|breakfast|snacks?|desserts?|sweets?|veg\w*|jain|cuisines?|kitchens?|biryanis?|rice|curr(?:y|ies)|paneer|chicken|samosas?|pakor\w*|parath\w*|rotis?|naans?|chai|tea|coffee|juice|shakes?|ice cream|cakes?|pasta|sushi|sandwich\w*|fries|pizzas?|burgers?|momos?|dosa|thali|noodles|salad|onions?|garlic|budget|arriv\w+|minutes?|mins?|how long|what else|(?:first|second|third|last|other|that|same) one|one more|do you have|fast\w*|rat(?:ed|ings?)|allerg\w+|dairy|gluten|soy|nuts?|peanuts?|shellfish|egg\w*|khana|khaana|khaoge|khaye\w*|teekha|bhook|mangwa\w*|cheap\w*|sast[aie]|halka|kitn[aei]|price|offers?|coupons?|discount|remove|hata\w*|bhej\w*|dikha\w*|wal[aie]|swap|cancel|track|address|incognito)\b|₹|खान|ऑर्डर|डिश|रेस्टोरेंट|मेनू|तीखा|भूख/i
export const namesFood = (text: string) => FOOD_WORDS.test(text) || foodTerms(romanise(text)).length > 0
export function aboutFood(text: string): boolean {
  if (text.split(' ').length <= 3 || namesFood(text)) return true
  const u = readUtterance(text)
  return u.affirm || u.deny || !!(u.diet || u.kitchen || u.maxTotal || u.maxEta || u.quantity || u.avoidAllergens.length || quickIntent(text, u) || settingsIn(text, u)) || wantsPlace(text)
}
