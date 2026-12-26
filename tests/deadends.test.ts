import { beforeAll, describe, expect, test } from 'bun:test'
import { and, eq } from 'drizzle-orm'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { dishes, getDish, getRestaurant, menuOf, restaurants } from '@/domain/catalog'
import type { GenieEvent } from '@/domain/events'
import { CITY_CENTRES, pinInCity } from '@/domain/geo'
import { dishChoices, nearest, search, standIns } from '@/domain/search'
import { CITIES, type Eater } from '@/domain/types'
import { readUtterance } from '@/domain/utterance'
import { notHere } from '@/server/agent/edit'
import { ideas, quickIntent } from '@/server/agent/quick'
import { runTurn, type TurnInput } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import { openChat } from '@/server/chats'
import type { Db } from '@/server/db/client'
import { orderEvents, orders, users } from '@/server/db/schema'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
const DOOLAPALLY = { lat: 17.545, lng: 78.44 }
type Call = [string, unknown]
const reply = (kind: string, a = {}): Call[] => [['reply', { kind, ...a }]]
let n = 0
async function chat(p: object = {}, at?: { lat: number; lng: number }) {
  const { token, userId } = await createEvalUser(db, evalProfile.parse({ diet: 'veg', allergens: [], city: 'Hyderabad', ...p })), id = await openChat(db, userId); let clock = new Date('2026-12-26T06:02:00Z')
  if (at) await db.update(users).set(at).where(eq(users.id, userId))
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

describe('the conversation from the recording', () => {
  test('every message gets dishes or a straight answer, and none costs an AI call', async () => {
    const c = await chat({}, DOOLAPALLY), first = await c.say('Something spicy under 200 in 45 minutes, no nuts')
    expect(first.dishes.length).toBeGreaterThan(0); expect(first.text).toContain('Nothing like that fits both ₹200 and 45 minutes'); for (const d of first.dishes) { expect(d.allergens).not.toContain('peanut'); expect(d.allergens).not.toContain('tree_nut'); expect(d.veg_type).toBe('veg'); expect(d.price > 200 || d.eta_minutes > 45).toBe(true) }
    for (const s of ['what about my previous meal', 'how long will it take to deliver my previous order']) { const r = await c.say(s); expect([r.text, r.calls]).toEqual(['You have no orders yet. What would you like to eat?', 0]) }
    for (const s of ['Idli Sambar under ₹300', 'Mysore Masala Dosa under ₹250', 'South Indian', 'Millet Khichdi under ₹350']) {
      const r = await c.say(s); expect([s, r.dishes.length > 0 || !!r.bill, r.calls]).toEqual([s, true, 0]); expect(r.text).not.toContain('I found nothing'); if (s !== 'South Indian') expect(r.heard).toContain('Within 45 min'); if (r.bill) await c.say('empty the cart')
      if (r.bill) await c.say('Something spicy in 45 minutes')
    }
  })
  test('choosing one of the closest dishes accepts its price and time once, and still needs a yes', async () => {
    const c = await chat({}, DOOLAPALLY), r = await c.say('Something spicy under 200 in 45 minutes, no nuts')
    for (const d of r.dishes) { await c.say('Something spicy under 200 in 45 minutes'); const b = await c.say({ action: 'add', dishId: d.dish_id }); expect(b.bill?.cart.items.map(i => i.dish_id)).toEqual([d.dish_id]); expect(await c.placed()).toBe(0); const k = await c.cart(); expect([k.maxTotal, k.maxEta]).toEqual([Math.max(200, d.price), Math.max(45, d.eta_minutes)]); await c.say('empty the cart') }
    await c.say('Something spicy under 200 in 45 minutes'); const one = await c.say('the first one'); expect(one.bill).toBeDefined(); expect(await c.placed()).toBe(0)
  })
  test('a dish that was not offered as over the limit asks about the time first', async () => {
    const c = await chat({}, DOOLAPALLY); await c.say('dosa within 41 minutes'); const slow = search({ city: 'Hyderabad', diet: 'veg', allergens: [], location: DOOLAPALLY }, { limit: 200, dishesPerRestaurant: 50 }).hits.flatMap(h => h.dishes).find(d => d.eta > 70)!
    const r = await c.say({ action: 'add', dishId: slow.dish.id }); expect([r.bill, r.chips]).toEqual([undefined, ['Yes', 'No']]); expect(r.text).toContain('longer than the 41 you asked for'); const y = await c.say('yes'); expect(y.bill?.cart.items[0]!.dish_id).toBe(slow.dish.id); expect(await c.placed()).toBe(0)
  })
  test('a limit can be dropped in words', async () => { const c = await chat({}, DOOLAPALLY); await c.say('dosa under 300 in 45 minutes'); await c.say('dosa, no time limit'); let k = await c.cart(); expect([k.maxTotal, k.maxEta]).toEqual([300, null]); await c.say('idli, any price'); k = await c.cart(); expect(k.maxTotal).toBeNull() })
  test('when the model gives up after empty searches, code still shows the closest dishes', async () => {
    const c = await chat({}, DOOLAPALLY); await c.say('dosa in 45 minutes'); for (const kind of ['nothing', 'ask']) { const r = await c.say('get me food that matches my mood today', [['search_restaurants', { query: 'millet khichdi', max_price: 100 }]], reply(kind)); expect([kind, r.dishes.length > 0]).toEqual([kind, true]) }
  })
})
describe('an answer to "Raise the limit?" in any words', () => {
  const asked = async () => { const c = await chat({}, DOOLAPALLY), list = await c.say('Idli Sambar under ₹300'), one = await c.say('the first one'), two = await c.say('make it two'); expect(list.dishes.length).toBeGreaterThan(0); expect([!!one.bill, two.chips, two.bill]).toEqual([true, ['Yes', 'No'], undefined]); return c }
  const count = (r: { bill?: { cart: { items: { quantity: number }[] } } }) => r.bill?.cart.items.map(i => i.quantity)
  test.each([['ok 600 tak chalega', 600], ['600', 600], ['600 is fine', 600], ['make it 600', 600], ['raise it to ₹600', 600], ['ok but under 590', 590], ['my budget is 600 for this order', 600], ['no limit', null], ['koi limit nahi', null]] as const)('%p gives the bill for two', async (words, max) => {
    const c = await asked(), r = await c.say(words, reply('help')); expect([words, count(r), r.calls, await c.placed()]).toEqual([words, [2], 0, 0]); expect((await c.cart()).maxTotal).toBe(max)
  })
  test.each(['only one then', 'ek hi rakho', 'just 1'])('%p keeps one', async words => { const c = await asked(), r = await c.say(words, reply('help')); expect([count(r), r.calls, (await c.cart()).maxTotal]).toEqual([[1], 0, 300]) })
  test('an amount that is still too low asks again with that amount', async () => { const c = await asked(), r = await c.say('310 tak'); expect([r.bill, r.chips, r.calls]).toEqual([undefined, ['Yes', 'No'], 0]); expect(r.text).toContain('₹310') })
  test('words nobody understands repeat the question', async () => { const c = await asked(), r = await c.say('hmm thoda zyada', reply('help')); expect([r.bill, r.chips]).toEqual([undefined, ['Yes', 'No']]); expect(count(await c.say('yes'))).toEqual([2]) })
  test('a new dish is still a new dish, and an order still needs a yes', async () => { const c = await asked(), r = await c.say('masala dosa under 600', reply('nothing')); expect(count(r)).not.toEqual([2]); expect(await c.placed()).toBe(0) })
  test('a time answers the question about time', async () => {
    const c = await chat({}, DOOLAPALLY); await c.say('dosa within 41 minutes'); const slow = search({ city: 'Hyderabad', diet: 'veg', allergens: [], location: DOOLAPALLY }, { limit: 200, dishesPerRestaurant: 50 }).hits.flatMap(h => h.dishes).find(d => d.eta > 70 && d.eta < 100)!
    for (const words of ['120 min chalega', '120']) { await c.say('empty the cart'); await c.say('dosa within 41 minutes'); await c.say({ action: 'add', dishId: slow.dish.id }); const r = await c.say(words, reply('help')); expect([words, r.bill?.cart.items[0]!.dish_id, r.calls, (await c.cart()).maxEta]).toEqual([words, slow.dish.id, 0, 120]) }
  })
})
describe('nearest', () => {
  const cities = Object.keys(CITY_CENTRES) as Eater['city'][], names = [...new Set(dishes.map(d => d.baseName))]
  test('never breaks a food rule, and always misses at least one limit', () => {
    let hits = 0
    for (let i = 0; i < 600; i++) {
      const eater: Eater = { city: cities[i % cities.length]!, diet: (['veg', 'jain', 'nonveg'] as const)[i % 3]!, allergens: i % 2 ? ['peanut', 'dairy'] : [], location: pinInCity(cities[i % cities.length]!) }, maxPrice = i % 4 === 1 ? undefined : 60 + (i * 37) % 300, maxEtaMinutes = i % 4 === 2 ? undefined : 10 + (i * 13) % 60, f = { query: names[(i * 7) % names.length]!, maxPrice, maxEtaMinutes }
      if (search(eater, f).exactMatch && search(eater, f).hits.length) continue
      const r = nearest(eater, f); if (!r) continue
      hits++; expect(new Set(r.dishes.map(d => d.dish.id)).size).toBe(r.dishes.length)
      for (const { dish: d, eta } of r.dishes) { expect(d.allergens.some(a => eater.allergens.includes(a))).toBe(false); if (eater.diet !== 'nonveg') expect(d.vegType).toBe('veg'); if (eater.diet === 'jain') expect(d.jainFriendly).toBe(true); expect(d.price > (maxPrice ?? Infinity) || eta > (maxEtaMinutes ?? Infinity)).toBe(true) }
    }
    expect(hits).toBeGreaterThan(50)
  })
  test('without a limit there is nothing to stretch', () => expect(nearest({ city: 'Hyderabad', diet: 'veg', allergens: [], location: DOOLAPALLY }, { query: 'sushi' })).toBeNull())
})
test('suggestions keep the limits of the chat, so pressing one always finds something', () => {
  const eater: Eater = { city: 'Hyderabad', diet: 'veg', allergens: ['peanut', 'tree_nut'], location: DOOLAPALLY }
  for (let h = 0; h < 24; h++) for (const chip of ideas(eater, new Date(Date.UTC(2026, 11, 26, h)), Math.random, { maxEtaMinutes: 60 }).chips) { const u = readUtterance(chip), q = chip.replace(/ under ₹\d+$/, ''); if (names(q)) expect([chip, search(eater, { query: q, maxPrice: u.maxTotal, maxEtaMinutes: 60 }).hits.length > 0]).toEqual([chip, true]) }
})
const names = (q: string) => dishes.some(d => d.baseName === q)

describe('questions about an order', () => {
  test.each(['how long will it take to deliver my previous order', 'when will my food arrive', 'where is my last order', 'how much time will my order take', 'is my order on the way', 'mera order kab aayega', 'mera khana kahan hai', 'has my order arrived'])('is read as tracking: %p', s => expect(quickIntent(s, readUtterance(s))?.kind).toBe('track'))
  test.each(['what about my previous meal', 'repeat my last order', 'order the same again', 'my last dinner'])('is read as the last order: %p', s => expect(quickIntent(s, readUtterance(s))?.kind).toBe('last'))
  test.each(['how long will a masala dosa take', 'when do you open', 'my friend wants idli again', 'cancel my previous order', 'food under 200'])('is neither: %p', s => expect(['track', 'last']).not.toContain(quickIntent(s, readUtterance(s))?.kind as string))
  test('a live order says how many minutes are left, a finished one can be ordered again', async () => {
    const c = await chat({ city: 'Bengaluru' }), d = menuOf('R001').find(x => x.vegType === 'veg')!; await c.say({ action: 'add', dishId: d.id }); await c.say({ action: 'confirm' }); expect(await c.placed()).toBe(1)
    const o = (await db.select().from(orders).where(eq(orders.userId, c.userId)))[0]!
    await db.update(orderEvents).set({ at: new Date(Date.now() + 25 * 60_000) }).where(and(eq(orderEvents.orderId, o.id), eq(orderEvents.status, 'DELIVERED'))); c.later((Date.now() - Date.parse('2026-12-26T06:02:00Z')) / 60_000)
    const live = await c.say('how long will my order take'); expect(live.text).toMatch(/It should reach you in about 2[45] minutes\./); expect(live.calls).toBe(0)
    await db.update(orderEvents).set({ at: new Date(Date.now() - 1000) }).where(eq(orderEvents.orderId, o.id))
    const ask = await c.say('what about my previous meal'); expect(ask.text).toContain(`1 × ${d.name}`); expect(ask.text).toEndWith('Shall I order it again?'); const yes = await c.say('yes'); expect(yes.bill?.cart.items.map(i => i.dish_id)).toEqual([d.id]); expect(await c.placed()).toBe(1)
    const over = await c.say('repeat my last order'); expect(over.text).toContain('Replace it with your last order?'); expect((await c.say('no')).ev.some(e => e.type === 'order')).toBe(false)
  })
})
describe('an order made before the address was set', () => {
  const swap = async (item: string) => { const c = await chat({ city: 'Bengaluru' }), eater: Eater = { city: 'Bengaluru', diet: 'veg', allergens: [], location: pinInCity('Bengaluru') }, d = search(eater, { query: item, limit: 50 }).hits.flatMap(h => h.dishes).find(x => x.dish.baseName.toLowerCase() === item)!.dish; await c.say({ action: 'add', dishId: d.id }); await db.update(users).set({ city: 'Hyderabad', ...DOOLAPALLY }).where(eq(users.id, c.userId)); return { c, d } }
  test('the bill finds the same dish in the new city, and nothing is ordered without a yes', async () => {
    const { c, d } = await swap('masala dosa'), r = await c.say({ action: 'bill' }); expect(r.text).toContain('does not deliver to Hyderabad'); const item = r.bill!.cart.items[0]!; expect(getDish(item.dish_id)!.baseName).toBe(d.baseName); expect(restaurants.find(x => x.id === getDish(item.dish_id)!.restaurantId)!.city).toBe('Hyderabad'); expect(r.bill!.cart.eta_minutes!).toBeLessThan(200); expect(await c.placed()).toBe(0)
  })
  test('a tiffin from another city never shows a time', async () => { const { c } = await swap('masala dosa'), { viewCart } = await import('@/server/commerce'), s = await c.cart(), [u] = await db.select().from(users).where(eq(users.id, c.userId)); const v = viewCart({ user: u as any, cart: s, orders: 0, coupon: false }); expect(v.eta_minutes).toBeNull(); expect(v.warnings[0]).toContain('does not deliver to Hyderabad') })
})
describe('a dish that no kitchen in the city sells', () => {
  const all = [...new Set(dishes.map(d => d.baseName))], sold = (city: string) => new Set(dishes.filter(d => getRestaurant(d.restaurantId)!.city === city).map(d => d.baseName))
  test('no dish on a city menu is ever called missing, and the cities named do sell it', () => {
    for (const city of CITIES) { const here = sold(city); for (const n of all) { const x = notHere(`2 ${n} please`, city); if (here.has(n)) expect([city, n, x]).toEqual([city, n, null]); for (const c of x?.cities ?? []) expect([n, c, sold(c).has(n)]).toEqual([n, c, true]) } }
  })
  test.each(['something without biryani', 'menu of Biryani Express 31', 'south indian', 'something light', '2 paneer biryani and a masala dosa', 'cancel my biryani', 'kuch meetha aur 2 lassi dikhao', 'something spicy and a pizza'])('is left alone: %p', s => expect(notHere(s, 'Bengaluru')).toBeNull())
  test('Genie says so at once, offers dishes like it, and asks no model', async () => {
    const c = await chat({ city: 'Bengaluru', allergens: ['soy'] }), r = await c.say('biryani under 60 rupees in 15 minutes, no peanuts')
    expect(r.calls).toBe(0); expect(r.text).toStartWith('No kitchen in Bengaluru has biryani. You can get it in Mumbai, Hyderabad and Chennai.'); expect(r.dishes.length).toBeGreaterThan(0)
    for (const d of r.dishes) { const x = getDish(d.dish_id)!; expect([x.vegType, x.allergens.includes('soy'), x.course === 'dessert', getRestaurant(x.restaurantId)!.city]).toEqual(['veg', false, false, 'Bengaluru']) }
    const b = await c.say('the first one'); expect(b.bill?.cart.items.map(i => i.dish_id)).toEqual([r.dishes[0]!.dish_id]); expect(await c.placed()).toBe(0)
  })
  test('with nothing like it, it asks for something else instead of offering an odd dish', async () => {
    const c = await chat({ city: 'Mumbai' }), r = await c.say('gulab jamun'); expect([r.calls, r.dishes.length, r.chips.length > 0]).toEqual([0, 0, true]); expect(r.text).toEndWith('What else would you like?')
    const p = await c.say('do you have pizza'); expect(p.text).toBe('No kitchen in Mumbai has pizza. What else would you like?')
  })
  test('the dishes offered obey every diet and allergy in every city', () => {
    for (const city of CITIES) for (const diet of ['veg', 'jain', 'eggetarian', 'nonveg'] as const) for (const n of all) for (const { dish: d } of standIns({ city, diet, allergens: ['dairy'], location: pinInCity(city) }, n)) {
      expect([n, d.name, d.allergens.includes('dairy'), getRestaurant(d.restaurantId)!.city]).toEqual([n, d.name, false, city]); if (diet === 'veg' || diet === 'jain') expect(d.vegType).toBe('veg'); if (diet === 'jain') expect(d.jainFriendly).toBe(true); if (diet === 'eggetarian') expect(d.vegType).not.toBe('nonveg')
    }
  })
})

describe('a quantity or a food rule after no dish was picked', () => {
  test('"make it two" takes the dish that was asked for, and still waits for a yes', async () => {
    const c = await chat({ diet: 'nonveg', city: 'Mumbai' }), first = await c.say('get me a chicken biryani'); expect(first.dishes.length).toBeGreaterThan(1)
    const two = await c.say('make it two'); expect([two.calls, two.bill!.cart.items.map(i => [i.dish_id, i.quantity]), await c.placed()]).toEqual([0, [[first.dishes[0]!.dish_id, 2]], 0])
  })
  test('after dishes that differ it asks which one, and both a tap and words keep the two', async () => {
    for (const how of ['tap', 'words']) {
      const c = await chat(), list = await c.say('something spicy'), two = await c.say('make it two')
      expect([two.calls, two.bill, two.text]).toEqual([0, undefined, 'Two of which dish?']); expect(two.dishes.map(d => d.dish_id)).toEqual(list.dishes.map(d => d.dish_id))
      const b = await c.say(how === 'tap' ? { action: 'add', dishId: two.dishes[1]!.dish_id } : 'the second one'); expect(b.bill!.cart.items.map(i => [i.dish_id, i.quantity])).toEqual([[two.dishes[1]!.dish_id, 2]])
    }
  })
  test('with nothing shown before, it asks for a dish', async () => { const r = await (await chat()).say('make it two'); expect([r.dishes, r.text.startsWith('Two of what?')]).toEqual([[], true]) })
  test('only food rules get dishes that follow them, without an AI call', async () => {
    for (const [said, p, avoid] of [['jain food, gluten free', { diet: 'jain', allergens: ['gluten'], city: 'Bengaluru' }, 'gluten'], ['vegan food', {}, 'dairy'], ['veg food without egg', { diet: 'nonveg' }, 'egg'], ['veg khana', { diet: 'nonveg' }, 'none']] as const) {
      const r = await (await chat(p)).say(said); expect([said, r.calls, r.dishes.length > 0]).toEqual([said, 0, true])
      for (const d of r.dishes) { const dish = getDish(d.dish_id)!; expect(dish.vegType).toBe('veg'); expect(dish.allergens).not.toContain(avoid); if (said.startsWith('jain')) expect(dish.jainFriendly).toBe(true) }
    }
  })
  test('a sentence with more than rules still goes to the AI', async () => { const r = await (await chat()).say('is jain food without onion tasty', reply('nothing')); expect(r.calls).toBeGreaterThan(0) })
})

describe('one food or another', () => {
  const eater = (city: Eater['city'], more: Partial<Eater> = {}): Eater => ({ diet: 'veg', allergens: [], kitchen: 'any', city, location: CITY_CENTRES[city], ...more })
  const found = (city: Eater['city'], query: string, more: Partial<Eater> = {}, f: object = {}) => { const r = search(eater(city, more), { query, ...f }); return { ...r, names: new Set(r.hits.flatMap(h => h.dishes.map(d => d.dish.baseName))) } }

  test('each food is matched on its own, in English, Hinglish and with a slash', () => {
    for (const q of ['paneer biryani or ek masala dosa', 'paneer biryani ya masala dosa', 'paneer biryani/masala dosa', 'Masala dosa, or paneer biryani please']) {
      const r = found('Hyderabad', q); expect([q, r.exactMatch, r.names.has('Paneer Biryani'), r.names.has('Masala Dosa')]).toEqual([q, true, true, true])
    }
    for (const [city, q, a, b] of [['Hyderabad', 'dosa ya idli', 'Masala Dosa', 'Idli Sambar'], ['Bengaluru', 'noodles or fried rice', 'Veg Hakka Noodles', 'Schezwan Fried Rice']] as const) { const r = found(city, q); expect([q, r.exactMatch, r.names.has(a), r.names.has(b)]).toEqual([q, true, true, true]) }
  })
  test('"paneer or chicken biryani" means two biryanis, but "dosa or paneer biryani" does not mean a dosa biryani', () => {
    expect([...found('Hyderabad', 'paneer or chicken biryani', { diet: 'nonveg' }).names].sort()).toEqual(['Hyderabadi Chicken Biryani', 'Paneer Biryani'])
    expect(dishChoices('dosa or paneer biryani')).toEqual(['dosa', 'paneer biryani'])
  })
  test('a food that nobody sells does not spoil the one that is there', () => {
    const r = found('Bengaluru', 'paneer biryani or masala dosa'); expect(r.exactMatch).toBe(true); expect(r.hits.length).toBeGreaterThan(0)
    for (const h of r.hits) for (const d of h.dishes) expect(d.dish.baseName).toMatch(/Masala Dosa/)
  })
  test('things to leave out are not choices', () => { expect(dishChoices('dosa, no paneer or rice')).toEqual([]); expect(dishChoices('no paneer or rice')).toEqual([]) })
  test('limits, diet and allergies hold for every food in the choice', () => {
    for (const city of CITIES) for (const h of found(city, 'paneer tikka salad or masala dosa or chicken biryani', { allergens: ['peanut'] }, { maxPrice: 300, maxEtaMinutes: 45 }).hits) for (const d of h.dishes) { expect(d.dish.vegType).toBe('veg'); expect(d.dish.price).toBeLessThanOrEqual(300); expect(d.eta).toBeLessThanOrEqual(45); expect(d.dish.allergens).not.toContain('peanut') }
  })
  test('two foods from two kitchens are both exact, and the answer says that they are apart', () => {
    const r = found('Hyderabad', 'paneer biryani and masala dosa'); expect([r.exactMatch, r.apart]).toEqual([true, true]); expect(r.names.has('Paneer Biryani') && r.names.has('Masala Dosa')).toBe(true)
    expect(found('Hyderabad', 'masala dosa and idli').apart).toBeUndefined()
  })
  test('Genie shows both from different kitchens, asks which, and never says that nothing matched', async () => {
    for (const [text, said] of [['I want a paneer biryani or ek masala dosa.', /which one would you like|which dish would you like/i], ['mujhe paneer biryani ya masala dosa chahiye', /kaunsa chahiye|kaunsi dish chahiye/i], ['मुझे पनीर बिरयानी या मसाला डोसा चाहिए', /kaunsa chahiye|kaunsi dish chahiye|which/i]] as const) {
      const c = await chat({}, DOOLAPALLY), r = await c.say(text), bases = r.dishes.map((d: { name: string }) => d.name.replace(/ \(.*/, ''))
      expect(r.text).toMatch(said); expect(r.text).not.toMatch(/exactly|bilkul waisa/i); expect(bases).toContain('Paneer Biryani'); expect(bases.some((b: string) => /Masala Dosa/.test(b))).toBe(true); expect(r.calls).toBe(0)
      expect((await c.say('the second one')).bill).toBeTruthy()
    }
  })
  test('Genie names the food it did not find, and still offers the other', async () => {
    const c = await chat({ city: 'Bengaluru' }), r = await c.say('paneer biryani or masala dosa'); expect(r.text).toMatch(/no paneer biryani that fits/i); expect(r.dishes.length).toBeGreaterThan(0)
  })
})

describe('a tiffin that already has food', () => {
  const filled = async () => { const c = await chat({}, DOOLAPALLY); await c.say('Idli Sambar'); const items = (await c.cart()).items; expect(items.length).toBe(1); return { c, items } }

  test('it can be emptied in any of the words the site uses, without the AI', async () => {
    for (const s of ['empty my tiffin', 'Clear the basket.', 'remove everything', 'remove all the dishes from my tiffin please', 'tiffin khali karo', 'cart khaali kar do', 'sab hata do', 'start over', 'टिफिन खाली करो', 'सब कुछ हटा दो']) {
      const { c } = await filled(), r = await c.say(s); expect([s, (await c.cart()).items.length, r.calls]).toEqual([s, 0, 0])
    }
  })
  test('asking for one food or another offers both and leaves the tiffin alone', async () => {
    const { c, items } = await filled(), r = await c.say('I want a paneer biryani or ek masala dosa.')
    expect(r.calls).toBe(0); expect(r.dishes.map(d => d.name.replace(/ \(.*/, ''))).toEqual(expect.arrayContaining(['Paneer Biryani'])); expect((await c.cart()).items).toEqual(items)
  })
  test('asking the same choice again shows the choice again, before and after emptying the tiffin', async () => {
    const ask = 'I want a paneer biryani or ek masala dosa.', { c, items } = await filled()
    for (const turn of [ask, ask, 'empty my tiffin', ask, ask]) {
      const r = await c.say(turn); expect([turn, r.calls]).toEqual([turn, 0]); if (turn !== ask) { expect((await c.cart()).items).toEqual([]); continue }
      expect(new Set(r.dishes.map(d => d.name.replace(/ \(.*/, '').replace(/^Mysore /, '')))).toEqual(new Set(['Paneer Biryani', 'Masala Dosa']))
    }
    expect(items.length).toBe(1)
  })
  test('an AI that removes or reduces a dish unasked is stopped by code, and one that was asked is not', async () => {
    const drop = (id: string): Call[] => [['add_to_cart', { dish_id: id, quantity: 0, mode: 'set' }]]
    for (const said of ['what would my grandmother enjoy on a rainy evening', 'which one of these suits a long train ride']) { const { c, items } = await filled(); const r = await c.say(said, drop(items[0]!.dishId), reply('ask')); expect(r.calls).toBeGreaterThan(0); expect([said, (await c.cart()).items]).toEqual([said, items]) }
    const { c, items } = await filled(); const r = await c.say('hmm my stomach hurts so please drop whatever is in there', drop(items[0]!.dishId), reply('ask')); expect([r.calls > 0, (await c.cart()).items.length]).toEqual([true, 0])
  })
})
