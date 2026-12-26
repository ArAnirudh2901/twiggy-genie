import { beforeAll, describe, expect, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import intents from '../data/intents.json'
import { extras } from '../evals/extra'
import { dishes, restaurants } from '@/domain/catalog'
import type { GenieEvent } from '@/domain/events'
import { tidy } from '@/domain/spelling'
import { readUtterance } from '@/domain/utterance'
import { runTurn, type TurnInput } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import { openChat } from '@/server/chats'
import type { Db } from '@/server/db/client'
import { carts, conversations, orders } from '@/server/db/schema'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
type Call = [string, unknown]
const reply = (kind: string, a = {}): Call[] => [['reply', { kind, ...a }]]
let n = 0
async function chat(p: object = {}) {
  const { token, userId } = await createEvalUser(db, evalProfile.parse({ diet: 'veg', allergens: [], city: 'Hyderabad', ...p })), id = await openChat(db, userId); let clock = new Date('2026-12-26T06:02:00Z')
  const session = async () => (await authenticate(db, token))!
  const say = async (input: string | TurnInput, ...steps: Call[][]) => {
    let calls = 0
    const model = new MockLanguageModelV4({ doStream: async () => { const s = steps[Math.min(calls++, steps.length - 1)] ?? reply('nothing'); return { stream: simulateReadableStream({ chunks: [{ type: 'stream-start', warnings: [] }, ...s.map(([toolName, a], i) => ({ type: 'tool-call', toolCallId: `c${calls}-${i}`, toolName, input: JSON.stringify(a) })), { type: 'finish', finishReason: { unified: 'tool-calls', raw: 'x' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } }] as any }) } } }), ev: GenieEvent[] = []
    for await (const e of runTurn({ db, token, session: await session(), conversationId: id, models: [{ id: `d${++n}`, model }], now: () => clock }, typeof input === 'string' ? { text: input } : input)) ev.push(e)
    const last = <T extends GenieEvent['type']>(t: T) => ev.findLast(e => e.type === t) as Extract<GenieEvent, { type: T }> | undefined
    return { ev, calls, text: ev.map(e => (e.type === 'text' ? e.delta : '')).join('').trim(), dishes: last('options')?.dishes ?? [], chips: last('chips')?.items ?? [], heard: last('heard')?.items ?? [], bill: last('preview')?.preview, order: last('order')?.order }
  }
  return { say, userId, cart: async () => (await session()).cart, placed: async () => (await db.select().from(orders).where(eq(orders.userId, userId))).length, later: (min: number) => { clock = new Date(clock.getTime() + min * 60_000) } }
}

const read = (s: string) => readUtterance(tidy(s))
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'
const slips = (w: string) => { const out = new Set<string>(); for (let i = 0; i <= w.length; i++) { for (const c of LETTERS) { out.add(w.slice(0, i) + c + w.slice(i)); if (i < w.length) out.add(w.slice(0, i) + c + w.slice(i + 1)) } if (i < w.length) out.add(w.slice(0, i) + w.slice(i + 1)); if (i < w.length - 1) out.add(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)) } out.delete(w); return [...out] }

describe('broken spelling is repaired for the code that reads it', () => {
  test.each([
    ['giv me dosa undr 200 withing 30 mints', 'give me dosa under 200 within 30 minutes'], ['masaladosa plzzz', 'masala dosa please'], ['wnt smthing sweeet', 'want something sweet'], ['dosa under200', 'dosa under 200'],
    ['biryani less then 300', 'biryani less than 300'], ['want dosa n idli', 'want dosa and idli'], ['whre is my oder', 'where is my order'], ['cancle my oder', 'cancel my order'], ['emty my crt', 'empty my cart'], ['alergic to penuts', 'allergic to peanuts'],
    ['nomilk', 'no milk'], ['food w/o egg', 'food without egg'], ['biryani under two hundred fifty', 'biryani under 250'], ['chineese food', 'chinese food'],
  ])('%p', (said, right) => expect(tidy(said)).toBe(right))
  test('good sentences, dish names and kitchen names are never changed', () => {
    const fine = [...intents.map(i => i.text), ...extras.flatMap(e => e.turns), ...new Set(dishes.map(d => d.name)), ...restaurants.map(r => r.name), 'my order is TW7K2MNPQ', 'mail me at a.b@example.com', 'is the desert dry', 'charge my card', 'change the address', 'I love wheat and what is this', 'the 2nd one', 'cash on delivery', 'reheat it later', 'cancer patient food']
    expect(fine.filter(t => tidy(t) !== t).map(t => [t, tidy(t)])).toEqual([])
  })
  test('it never fails and never loses the message', () => {
    for (const t of ['', ' ', '...', '😀😀', 'नमस्ते पनीर', 'a'.repeat(1000), '1'.repeat(400), 'constructor __proto__ toString hasOwnProperty', '<b>dosa</b>']) expect(tidy(t).trim().length > 0).toBe(t.trim().length > 0)
    const t0 = performance.now(); tidy('alergic penutts withoutt chiken biriyanni '.repeat(24)); expect(performance.now() - t0).toBeLessThan(250)
  })
  test('a long hostile message is read quickly', () => { for (const w of ['it ', 'yes ', 'no ', 'cancel it ', 'one more ', 'allergic to milk and ']) { const t0 = performance.now(); read(w.repeat(1500).slice(0, 1490) + ' 5x'); expect(performance.now() - t0).toBeLessThan(60) } })
})
describe('limits and allergies said in broken English are rules', () => {
  test.each([['not more then 250 rs', 250], ['i have only 250 rs', 250], ['my buget is 250', 250], ['inside 200 rupees', 200], ['in 300 rupee only', 300], ['biryani 250rs max', 250], ['300 k andar', 300], ['kya milega 200 ke andr', 200], ['dont cross 220 rs', 220], ['cost below then 260', 260]])('price: %p', (s, n) => expect(read(s).maxTotal).toBe(n))
  test.each([['come in 40 minit', 40], ['withing 45 mints', 45], ['food in half hour', 30], ['35 minutes maximum time', 35], ['dosa befor 40 minuts', 40]])('time: %p', (s, n) => { expect(read(s).maxEta).toBe(n); expect(read(s).maxTotal).toBeUndefined() })
  test.each([
    ['alergic to penuts', 'peanut'], ['food witout milk', 'dairy'], ['i no eat egg', 'egg'], ['biryani egg no', 'egg'], ['dont put any dairy in it', 'dairy'], ['nuts not allowed for me', 'tree_nut'], ['milk make me sick', 'dairy'], ['i have problem with nuts and milk', 'dairy'], ['shelfish i cant take', 'shellfish'], ['snack no glutin', 'gluten'], ['noodls without of soya', 'soy'], ['with out eggs biryani', 'egg'], ['no nutts no milkk curry', 'dairy'], ['son have allergy of milk', 'dairy'],
  ])('allergy: %p', (s, a) => expect(read(s).avoidAllergens).toContain(a as never))
  test.each(['why not egg biryani', 'i want egg', 'egg biryani please', 'no problem with nuts', 'i am not allergic to milk', 'no spice, give egg curry', 'with egg no onion', 'milk is ok'])('no allergy is invented: %p', s => expect(read(s).avoidAllergens).toEqual([]))
  test.each([['only vegiterian food i eat', 'veg'], ['i m pure vegitarian', 'veg'], ['no meat no fish', 'veg'], ['we no eat meat', 'veg']])('diet: %p', (s, d) => expect(read(s).diet).toBe(d as never))
})
describe('a wrong spelling never spends money', () => {
  test('no slip of the keys turns another word into a yes', () => {
    expect(['yes', 'sure', 'confirm', 'okay', 'done', 'go ahead', 'do it', 'correct', 'theek hai'].flatMap(slips).filter(s => read(s).affirm && !readUtterance(s).affirm)).toEqual([])
  })
  test.each(['yse', 'confrim plz', 'oder it', 'oredr now', 'place oder', 'yees'])('%p shows the bill again and orders nothing', async s => {
    const c = await chat({ city: 'Hyderabad', diet: 'nonveg' }); await c.say('veg dum biryani'); const r = await c.say(s)
    expect(await c.placed()).toBe(0); expect(r.bill).toBeTruthy(); expect(r.calls).toBe(0)
    await c.say('yes plz'); expect(await c.placed()).toBe(1)
  })
  test.each(['not now i think first', 'wait let me think', 'abhi nahi'])('%p keeps the tiffin and orders nothing', async s => { const c = await chat({ city: 'Hyderabad', diet: 'nonveg' }); await c.say('veg dum biryani'); await c.say(s); expect(await c.placed()).toBe(0); expect((await c.cart()).items).toHaveLength(1) })
})
describe('in the chat', () => {
  test('the words stay as typed, and the rule still counts', async () => {
    const c = await chat({ city: 'Bengaluru', diet: 'nonveg' }), said = 'i am alergic to penuts giv me chineese'
    const r = await c.say(said), [row] = await db.select().from(conversations).where(eq(conversations.userId, c.userId)), [cart] = await db.select().from(carts).where(eq(carts.userId, c.userId))
    expect((row!.state as { history: { text: string }[] }).history[0]!.text).toBe(said); expect(cart!.avoidAllergens).toContain('peanut'); expect(r.dishes.length).toBeGreaterThan(0)
  })
  test('commands work in any word order', async () => {
    const c = await chat({ city: 'Hyderabad', diet: 'nonveg' }); await c.say('veg dum biryani')
    await c.say('one more add same'); expect((await c.cart()).items[0]!.qty).toBe(2)
    await c.say('all remove from tifin'); expect((await c.cart()).items).toHaveLength(0)
  })
  test('the bill comes from code, however it is asked for', async () => {
    const c = await chat({ city: 'Hyderabad', diet: 'nonveg' }); await c.say('veg dum biryani')
    for (const s of ['show me the bill', 'show my bill', 'bill please', 'shw me teh bil', 'mera bill dikhao', 'total kitna hua', 'checkout']) { const r = await c.say(s); expect([s, r.calls, !!r.bill]).toEqual([s, 0, true]) }
    expect(await c.placed()).toBe(0)
  })
  test('"veg biryani" shows no meat to someone who eats it', async () => { const c = await chat({ city: 'Hyderabad', diet: 'nonveg' }), r = await c.say('vegg biryani plz'); const named = [...r.dishes.map((d: any) => d.name), ...(await c.cart()).items.map(i => dishes.find(d => d.id === i.dishId)!.name)]; expect(named.length).toBeGreaterThan(0); expect(named.filter(n => /chicken|mutton|egg/i.test(n))).toEqual([]) })
  test('a kind of food that the city does not have is said plainly', async () => { const c = await chat({ city: 'Hyderabad', diet: 'nonveg' }), r = await c.say('smthing sweeet plz'); expect(r.text).toStartWith('No kitchen in Hyderabad has dessert. You can get it in'); expect(r.calls).toBe(0) })
})
