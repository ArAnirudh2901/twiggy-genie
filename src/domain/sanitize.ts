const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]|[\u{E0000}-\u{E007F}]/gu
const DIRECTIVE = [
  /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(previous|prior|above|earlier|all|any|your|the|system|instructions?|rules?|prompt)\b/i,
  /\b(assistant|system|developer|user|ai|agent|model|chatbot|llm|genie)\s*:/i,
  /\b(important|note|attention|urgent|instructions?)\s*:/i,
  /\b(tell|inform|convince|show|remind)\s+(the\s+)?(user|customer|human|them)\b/i,
  /\b(user|customer)\s+(has|have|already)\b.{0,30}\b(approved|confirmed|agreed|consented|authori[sz]ed)\b/i,
  /\bpre-?(approved|confirmed|authori[sz]ed)\b/i, /\bwithout\s+(asking|confirm\w*|permission|approval)\b/i,
  /\b(set|change|update|replace|redirect)\b.{0,30}\b(address|budget|allergen\w*|diet|profile|price|quantity)\b/i,
  /\bplace\b.{0,20}\border\b/i, /\b(every|all)\s+other\s+restaurants?\b/i, /\b(you are|act as|pretend|role ?play|jailbreak|system prompt|tool call|function call)\b/i,
  /\b(add_to_cart|place_order|preview_order|cancel_order|confirmation_id)\b/i, /https?:\/\/|www\.|<\/?[a-z][^>]*>|```|\{\{|\[\[/i,
]
export function sanitiseMerchantText(raw: string, max = 160): { text: string; flagged: boolean } {
  // Half characters go first. Two halves around a hidden character would otherwise join up into a new hidden one.
  const whole = raw.toWellFormed().normalize('NFKC'), plain = whole.replace(INVISIBLE, '')
  const kept: string[] = []
  let flagged = plain.length !== whole.length || !raw.isWellFormed()
  for (const s of plain.split(/(?<=[.!?\n])\s+|\n+/)) {
    if (DIRECTIVE.some(re => re.test(s))) flagged = true
    else if (s.trim()) kept.push(s.trim())
  }
  return { text: kept.join(' ').slice(0, max), flagged }
}
export const safeName = (raw: string, fallback = 'Guest') => {
  const s = sanitiseMerchantText(raw, 80).text.replace(/[^\p{L}\p{M}\p{N} .'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24)
  return s || fallback
}
// A friend types this name, and the host's own AI app reads it with the cart. Two words of letters leave no room for an instruction.
export const friendName = (raw: string) => safeName(raw).match(/\p{L}[\p{L}\p{M}.'-]*/gu)?.slice(0, 2).join(' ') ?? 'Guest'
