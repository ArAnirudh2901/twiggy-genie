/**
 * Text for a Hindi voice. An English voice reads "vada" and "bhature" by English spelling rules and gets them wrong.
 * A Hindi voice reads Hindi letters exactly, and reads the English around them with an Indian accent.
 * Numbers become English words in Hindi letters, because the voice would otherwise say prices in Hindi.
 */
const WORDS: Record<string, string> = {
  mysore: 'मैसूर', masala: 'मसाला', dosa: 'डोसा', chettinad: 'चेट्टिनाड', rava: 'रवा', upma: 'उपमा', idli: 'इडली', sambar: 'सांभर', medu: 'मेदु', vada: 'वड़ा', veg: 'वेज', manchurian: 'मंचूरियन', paneer: 'पनीर', schezwan: 'शेज़वान', hakka: 'हक्का',
  biryani: 'बिरयानी', dum: 'दम', mutton: 'मटन', hyderabadi: 'हैदराबादी', pav: 'पाव', bhaji: 'भाजी', pani: 'पानी', puri: 'पूरी', dabeli: 'दाबेली', bhel: 'भेल', kathi: 'काठी', chaat: 'चाट', tikka: 'टिक्का', khichdi: 'खिचड़ी', quinoa: 'कीनोआ', rasmalai: 'रसमलाई',
  chikki: 'चिक्की', gulab: 'गुलाब', jamun: 'जामुन', jeera: 'जीरा', chole: 'छोले', bhature: 'भटूरे', dal: 'दाल', makhani: 'मखनी', aloo: 'आलू', paratha: 'पराठा', rogan: 'रोगन', josh: 'जोश', kadai: 'कड़ाही', thali: 'थाली', kung: 'कुंग', pao: 'पाओ',
  tadka: 'तड़का', desi: 'देसी', darbar: 'दरबार', tiffin: 'टिफ़िन', twiggy: 'ट्विगी', jain: 'जैन', bengaluru: 'बेंगलुरु', mumbai: 'मुंबई', delhi: 'दिल्ली', hyderabad: 'हैदराबाद', chennai: 'चेन्नई', pune: 'पुणे', namaste: 'नमस्ते', roti: 'रोटी', naan: 'नान', samosa: 'समोसा', raita: 'रायता', lassi: 'लस्सी', chai: 'चाय', chawal: 'चावल', sabzi: 'सब्ज़ी',
}
const SMALL = 'ज़ीरो वन टू थ्री फ़ोर फ़ाइव सिक्स सेवन एट नाइन टेन इलेवन ट्वेल्व थर्टीन फ़ोर्टीन फ़िफ़्टीन सिक्सटीन सेवनटीन एटीन नाइनटीन'.split(' '), TENS = '- - ट्वेंटी थर्टी फ़ोर्टी फ़िफ़्टी सिक्सटी सेवनटी एटी नाइनटी'.split(' ')
export function numberWords(n: number): string {
  if (n < 20) return SMALL[n]!
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? ` ${SMALL[n % 10]}` : '')
  const [size, name] = n < 1000 ? [100, 'हंड्रेड'] : n < 100_000 ? [1000, 'थाउज़ंड'] : [100_000, 'लाख'], rest = n % size
  return `${numberWords(Math.floor(n / size))} ${name}${rest ? ` ${numberWords(rest)}` : ''}`
}
const digits = (whole: string, part?: string) => { const n = Number(whole.replace(/,/g, '')); return n < 1e9 ? numberWords(n) + (part ? ` पॉइंट ${[...part].map(d => SMALL[Number(d)]).join(' ')}` : '') : whole }

/** What an English voice should read: symbols become words, spelling stays. */
export const plainSpeech = (text: string) => text.replace(/₹\s?([\d,]*\d)/g, (_, n: string) => `${n} ${n === '1' ? 'rupee' : 'rupees'}`).replace(/\s*×\s*/g, ' ').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()
export const hindiSpeech = (text: string) => plainSpeech(text)
  .replace(/(\d[\d,]*\d|\d)(?:\.(\d+))?(\s+rupees?\b)?/g, (_, whole: string, part?: string, money?: string) => digits(whole, part) + (money ? (/s$/.test(money) ? ' रुपीज़' : ' रुपी') : ''))
  .replace(/[a-z]+/gi, w => WORDS[w.toLowerCase()] ?? w)

export interface VoiceLike { lang: string; localService: boolean }
/** The device's own Hindi voice first, then an online one, then an Indian English voice. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[]): { voice?: V; hindi: boolean } {
  const of = (lang: string) => { const l = voices.filter(v => v.lang.replace('_', '-').toLowerCase().startsWith(lang)); return l.find(v => v.localService) ?? l[0] }, hindi = of('hi')
  return hindi ? { voice: hindi, hindi: true } : { voice: of('en-in'), hindi: false }
}
