import type { Pool } from '@/server/agent/suggest'

export const one = <T,>(list: readonly T[], random: () => number = Math.random): T | undefined => list[Math.floor(random() * list.length)]
/** What an example is about: "Garam Pav Bhaji, 300 ke andar" and "Pav Bhaji for two, under 700" are both "pav bhaji". */
export const subject = (t: string) => t.toLowerCase().replace(/^garam /, '').split(/ under | without | for | bina | khana|, /)[0]!
/** Three examples of three different kinds, each about something not already on screen. */
export function pickExamples(pool: Pool, shown: readonly string[], random: () => number = Math.random): string[] {
  const kinds: (keyof Pool)[] = ['dish', 'sharing', 'without', 'hinglish'], used = new Set(shown.map(subject)), out: string[] = []
  kinds.splice(Math.floor(random() * kinds.length), 1)
  for (const k of kinds) { const t = one(pool[k].filter(x => !used.has(subject(x))), random); if (t) { out.push(t); used.add(subject(t)) } }
  return out
}
