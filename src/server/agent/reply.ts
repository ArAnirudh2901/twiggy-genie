import { jsonSchema, tool } from 'ai'
import { z } from 'zod'
import type { OptionCard } from '@/domain/events'
import { FACTS, HELP, say, type Text } from './say'

const KINDS = ['offer', 'facts', 'ask', 'which_item', 'which_kitchen', 'nothing', 'help', 'thanks', 'off_topic'] as const
const shape = z.object({
  kind: z.enum(KINDS).describe('offer: dishes to choose from. facts: details of dishes. ask: nothing concrete was said. which_item: the request fits two dishes in the cart. which_kitchen: the named restaurant does not exist. nothing: no dish fits. help: how Twiggy works. thanks: thanks, praise or goodbye. off_topic: anything that is not ordering food here.'),
  dish_ids: z.array(z.string()).max(4).optional().describe('For offer and facts: ids from the results or <state>, best first.'),
  facts: z.array(z.enum(FACTS)).max(3).optional().describe('For facts: what the user asked about.'),
  help: z.enum(HELP).optional().describe('For help: the topic.'),
  also_off_topic: z.boolean().optional().describe('true when the message also asked for something that is not food.'),
})
const { $schema: _, ...schema } = z.toJSONSchema(shape) as Record<string, unknown>
export const replyTool = tool({ description: 'Answer the user. The app writes the sentence from your choice, so this is the only way to say anything.', inputSchema: jsonSchema(schema) })

const tolerant = z.object({ kind: z.enum(KINDS), dish_ids: z.array(z.string()).catch([]), facts: z.array(z.enum(FACTS)).catch([]), help: z.enum(HELP).catch('how_to_order'), also_off_topic: z.boolean().catch(false) })
export type Reply = z.infer<typeof tolerant>
export const readReply = (input: unknown): Reply | null => tolerant.safeParse(input).data ?? null

export interface Facts { known: ReadonlyMap<string, OptionCard>; found: OptionCard[]; searched: boolean; closest: 'no' | 'yes' | 'allergy'; why: string | null; kitchens: string[]; inCart: string[]; part: string }
export interface Answer { text: Text; dishes: OptionCard[]; chips: 'ideas' | 'cart' | string[]; offTopic: boolean }
export function answer(r: Reply | null, f: Facts): Answer {
  const lead: Text | null = f.why ? () => f.why! : f.closest === 'no' ? null : say.notExactly(f.closest === 'allergy')
  const picked = [...new Set(r?.dish_ids)].flatMap(id => f.known.get(id) ?? []).slice(0, 4)
  const plain = (text: Text, chips: Answer['chips'] = []): Answer => ({ text, dishes: [], chips, offTopic: false }), nothing = () => plain(say.join(lead, say.nothing), 'ideas')
  const offer = (dishes: OptionCard[]): Answer => (dishes.length ? { ...plain(say.join(lead, say.offer(dishes))), dishes } : nothing())
  const refuse = (): Answer => ({ ...plain(say.scope, 'ideas'), offTopic: true })
  const choose = (): Answer => {
    switch (r?.kind) {
      case 'offer': return offer(picked.length ? picked : f.found.slice(0, 4))
      case 'facts': return picked.length ? { ...plain(say.facts(picked, r.facts, picked.some(d => !f.inCart.includes(d.dish_id)))), dishes: picked } : offer(f.found.slice(0, 4))
      case 'which_item': return f.inCart.length ? plain(say.which, 'cart') : plain(say.mood(f.part), 'ideas')
      case 'which_kitchen': return f.kitchens.length ? plain(say.kitchens(f.kitchens), f.kitchens) : nothing()
      case 'ask': return f.searched && !f.found.length ? nothing() : plain(say.mood(f.part), 'ideas')
      case 'nothing': return f.searched || f.why ? nothing() : plain(say.mood(f.part), 'ideas')
      case 'help': return plain(say.help[r.help])
      case 'thanks': return plain(say.thanks)
      case 'off_topic': return refuse()
      default: return f.found.length ? offer(f.found.slice(0, 4)) : refuse()
    }
  }
  const a = choose()
  return r?.also_off_topic && !a.offTopic ? { ...a, text: say.join(say.foodPart, a.text) } : a
}
