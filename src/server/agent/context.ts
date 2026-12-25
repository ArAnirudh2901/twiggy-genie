import type { ModelMessage } from 'ai'
import type { OptionCard } from '@/domain/events'
import { readUtterance } from '@/domain/utterance'
import { quickIntent } from './quick'

/**
 * Builds everything a model reads about a chat. The talk is stored by Twiggy, never by an AI company, and no model id or key takes part in
 * choosing it, so whichever model answers next reads the same conversation.
 */
export interface Line { role: 'user' | 'assistant'; text: string; /** Kept for the person only. No model reads this line. */ aside?: true }
export interface Memory { history: Line[]; /** Dishes shown or chosen in this chat, newest first. */ seen: string[] }
/** One round of tool calls. `by` is the model that asked for them. */
export interface Step { by: string; said: ModelMessage[]; results: { id: string; name: string; text: string }[] }

export const KEEP = { lines: 60, dishes: 16 }
/** Most tokens each part may use. The same for every model, so a switch never shortens what the next one reads. */
const ROOM = { recent: 1000, earlier: 500, results: 1800 }, RECENT_LINES = 12, SHORT = 120

/** Counted without the company's own tokenizer, and on the high side: Hindi letters cost far more than Latin ones. */
export function tokens(text: string): number { let wide = 0; for (const c of text) if (c > '\u007f') wide++; return Math.ceil((text.length - wide) / 3.5 + wide) }
/** Keeps whole lines from the top, because the best matches come first. */
function fit(text: string, room: number): string {
  if (tokens(text) <= room) return text
  const lines = text.split('\n'), kept: string[] = []
  let left = room - 15
  for (const l of lines) { left -= tokens(l) + 1; if (left < 0) break; kept.push(l) }
  return [...kept, `(${lines.length - kept.length} more lines left out)`].join('\n')
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, PHONE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g
/** Typed words as a model may read them: they cannot open or close one of our own blocks, and contact details stay here. */
export const typed = (text: string) => text.replace(/[<>]/g, ' ').replace(EMAIL, '[email]').replace(PHONE, '[phone]')

/** The last turns word for word, and from the ones before only what the person asked for, shortened. */
export function recall(history: Line[]): { recent: ModelMessage[]; earlier: string[] } {
  const recent: ModelMessage[] = [], earlier: string[] = []
  let room = ROOM.recent, spare = ROOM.earlier, open = true
  for (let i = history.length - 2; i >= 0; i -= 2) {
    const ask = history[i]!, answer = history[i + 1]!, said = typed(ask.text), cost = tokens(said) + tokens(answer.text)
    if (ask.aside || !ask.text || !answer.text) continue
    if (open &&= recent.length < RECENT_LINES && cost <= room) { room -= cost; recent.unshift({ role: 'user', content: said }, { role: 'assistant', content: typed(answer.text) }); continue }
    const u = readUtterance(ask.text), short = said.length > SHORT ? `${said.slice(0, SHORT)}…` : said
    if (u.affirm || u.deny || quickIntent(ask.text, u) || earlier.includes(short)) continue
    if ((spare -= tokens(short) + 2) < 0) break
    earlier.unshift(short)
  }
  return { recent, earlier }
}
/** After a turn: what this chat keeps. */
export const remember = (m: Memory, turn: { asked: string; answered: string; aside: boolean; dishes: string[] }): Memory => ({
  history: [...m.history, ...[{ role: 'user' as const, text: turn.asked }, { role: 'assistant' as const, text: turn.answered }].map(l => (turn.aside ? { ...l, aside: true as const } : l))].slice(-KEEP.lines),
  seen: [...new Set([...turn.dishes, ...m.seen])].slice(0, KEEP.dishes),
})

const dish = (o: OptionCard) => `${o.dish_id} ${o.name} ₹${o.price} spice ${o.spice_level}, ${o.restaurant}`
/** The dishes and wishes a model may still use. A dish the person can no longer order keeps its place in the list, so "the second one" stays right, but not its id. */
export const chatFacts = (last: OptionCard[], before: OptionCard[], earlier: string[], ok: (id: string) => boolean) => [
  `last shown: ${last.map((o, i) => `${i + 1}) ${ok(o.dish_id) ? dish(o) : 'a dish that does not fit this user any more'}`).join('; ') || 'nothing'}`,
  ...(before.length ? [`shown earlier: ${before.map(dish).join('; ')}`] : []),
  ...(earlier.length ? [`earlier requests in this chat, oldest first: ${earlier.map(t => `"${t}"`).join(' ')}`] : []),
]

/** Private thinking and signatures belong to the model that wrote them. Any other model gets the plain call. */
function plain(m: ModelMessage): ModelMessage {
  if (m.role !== 'assistant' || typeof m.content === 'string') return m
  const content: typeof m.content = []
  for (const p of m.content) if (p.type === 'text' && p.text) content.push({ type: 'text', text: p.text }); else if (p.type === 'tool-call') content.push({ type: 'tool-call', toolCallId: p.toolCallId, toolName: p.toolName, input: p.input })
  return { role: 'assistant', content }
}
/** This turn's tool calls as one model may read them. The newest results get their room first. */
export function stepsFor(model: string, steps: Step[]): ModelMessage[] {
  let room = ROOM.results
  return steps.toReversed().flatMap(s => {
    const results = s.results.map((r, i) => { const text = fit(r.text, Math.max(40, Math.floor(room / (s.results.length - i)))); room = Math.max(0, room - tokens(text)); return { type: 'tool-result' as const, toolCallId: r.id, toolName: r.name, output: { type: 'text' as const, value: text } } })
    return [[...s.said.filter(m => m.role === 'assistant').map(m => (s.by === model ? m : plain(m))), { role: 'tool' as const, content: results }]]
  }).toReversed().flat()
}
