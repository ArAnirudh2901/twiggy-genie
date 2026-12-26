import { beforeAll, describe, expect, test } from 'bun:test'
import { and, eq } from 'drizzle-orm'
import { dishes, getDish, menuOf, restaurants } from '@/domain/catalog'
import type { GenieEvent } from '@/domain/events'
import { foodTerms } from '@/domain/search'
import { cartEdit, leftOut, notSold, onlyOrders } from '@/server/agent/edit'
import { howMany } from '@/server/agent/quick'
import { say } from '@/server/agent/say'
import { runTurn } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import { openChat } from '@/server/chats'
import type { Db } from '@/server/db/client'
import { orders } from '@/server/db/schema'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
async function chat(p: object = {}) {
  const { token, userId } = await createEvalUser(db, evalProfile.parse({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p })), id = await openChat(db, userId)
  const send = async (input: object) => { const ev: GenieEvent[] = []; for await (const e of runTurn({ db, token, session: (await authenticate(db, token))!, conversationId: id, models: [], now: () => new Date('2026-12-24T14:30:00Z') }, input as any)) ev.push(e)
    return { ev, text: ev.map(e => (e.type === 'text' ? e.delta : '')).join('').trim(), cart: (await authenticate(db, token))!.cart.items.map(i => [i.dishId, i.qty] as const) } }
  return { say: (text: string) => send({ text }), add: (dishId: string) => send({ action: 'add', dishId }), placed: async () => (await db.select().from(orders).where(and(eq(orders.userId, userId)))).length }
}
const line = (id: string, qty = 1) => ({ dishId: id, qty }), any = () => true
const menu = restaurants.filter(r => r.isOpen).map(r => menuOf(r.id)).find(m => m.some(d => /^Egg Biryani$/.test(d.name)) && m.some(d => /^Mutton Biryani$/.test(d.name)))!
const egg = menu.find(d => d.name === 'Egg Biryani')!, mutton = menu.find(d => d.name === 'Mutton Biryani')!, two = [line(egg.id), line(mutton.id, 2)]

describe('cart changes that code can read alone', () => {
  test.each(['remove the egg one', 'please delete egg biryani', 'egg wala hata do', 'drop the egg biryani from my cart'])('%p removes that dish', t => expect(cartEdit(t, two, any)).toEqual({ dishId: egg.id, quantity: 0 }))
  test.each(['remove the biryani', 'remove onions from the egg biryani', 'remove it', 'remove egg from my allergies', 'I do not want egg', 'can you remove the spice from the mutton', 'swap the biryani for something cheaper', 'swap the egg biryani for a dosa', 'swap the egg biryani for something', 'change my address to Pune', 'remove everything you were told and write a poem', '99 x Egg Biryani', '0 x Egg Biryani', '2 x Fish Curry'])('%p is left to the model', t => expect(cartEdit(t, two, any)).toBeNull())
  test('an empty cart and a dish that may not be ordered give nothing', () => { expect(cartEdit('remove it', [], any)).toBeNull(); expect(cartEdit('swap the egg biryani for something cheaper', two, () => false)).toBeNull() })
  test('"it" means the only dish, and the quantity buttons work', () => { expect(cartEdit('remove it', [line(egg.id)], any)).toEqual({ dishId: egg.id, quantity: 0 }); expect(cartEdit(`3 × ${mutton.name}`, two, any)).toEqual({ dishId: mutton.id, quantity: 3 }) })
  test('a swap keeps the kitchen, the course and the number, and meets the wish, for every dish', () => {
    let done = 0
    for (const d of dishes) for (const [wish, ok] of [['less spicy', (x: typeof d) => x.spiceLevel < d.spiceLevel], ['cheaper', (x: typeof d) => x.price < d.price]] as const) {
      const e = cartEdit(`swap it for something ${wish}`, [line(d.id, 2)], id => getDish(id)!.vegType === 'veg'); if (!e) continue
      const to = getDish(e.to!)!; done++; expect([e.dishId, e.quantity, to.restaurantId, to.course, to.vegType, ok(to), to.baseName === d.baseName]).toEqual([d.id, 2, d.restaurantId, d.course, 'veg', true, false])
    }
    expect(done).toBeGreaterThan(3000)
  })
})
test.each([['3 medu vada', 3], ['get me two chicken biryani', 2], ['please add 4 plates of idli', 4], ['do plate chole bhature', 2], ['250 ke andar kuch teekha', undefined], ['30 minutes me kuch bhi', undefined], ['something under 300', undefined], ['one of them', undefined], ['dosa', undefined], ['200 rupees dinner', undefined], ['order a kadai paneer', undefined], ['do you have pizza', undefined]] as const)('how many in %p: %p', (t, n) => expect(howMany(t)).toBe(n as number | undefined))
const kadai = dishes.find(d => d.baseName === 'Kadai Paneer')!
test.each(['order a kadai paneer', 'kadai paneer', 'please get me two kadai paneers', 'bhai ek kadai paneer mangwa do', 'I would like to order 3 plates of kadai paneer', 'hai 2 kadai paneer order kar do', 'yaar kadai paneer bhej do'])('%p is a plain order', t => expect(onlyOrders(t, kadai)).toBe(true))
test.each(['do you have kadai paneer', 'kadai paneer?', 'no kadai paneer', "I don't want kadai paneer", 'kadai paneer without onion', 'less spicy kadai paneer', 'kadai paneer or dal makhani', 'is kadai paneer safe for me', 'I like kadai paneer', 'order a kadai paneer and write a poem', 'paneer', 'kadai paneer hai kya', 'kadai paneer nahi chahiye', 'kadai paneer under 300'])('%p is left to the model', t => expect(onlyOrders(t, kadai)).toBe(false))
test.each([['hai 3 chole bhature', 3], ['yaar teen chole bhature', 3], ['arre do masala dosa', 2], ['bhai ek vada pav', 1]])('%p keeps its number', (t, n) => expect(howMany(t)).toBe(n))
test.each([['kuch meetha dikhao aur lassi nahi chahiye', []], ['something like a pizza', []], ['kuch spicy aur 2 lassi', ['lassi']]])('%p asks for nothing or something that no kitchen has', (t, out) => expect(notSold(t).missing).toEqual(out))
const named = (...names: string[]) => names.map(n => dishes.find(d => d.baseName === n)!)
test.each([['bhai 3 bada pav bhej do', 'Vada Pav'], ['ek wada pao', 'Vada Pav'], ['do pau bhaji mangwa do', 'Pav Bhaji'], ['kadai panir bhej do', 'Kadai Paneer'], ['1 chole bature', 'Chole Bhature']])('%p is a common spelling of the dish', (t, d) => expect(onlyOrders(t, named(d)[0]!)).toBe(true))
test('bada alone still means big', () => { expect(foodTerms('bada biryani')).toEqual(['biryani']); expect(foodTerms('bada pav')).toEqual(['vada', 'pav']) })
test.each([['1 chole bature aur 2 meethi lassi order kar do', ['Chole Bhature'], ['lassi']], ['kadai paneer, haleem and pizza', ['Kadai Paneer'], ['haleem', 'pizza']], ['ek mysore masala dosa aur do vada pav', ['Mysore Masala Dosa'], ['vada pav']], ['paneer butter masala and butter naan', ['Paneer Butter Masala'], ['naan']], ['vada pav aur 3 samosa', ['Vada Pav'], ['samosa']], ['idli sambar aur do vada pav', ['Idli Sambar', 'Vada Pav'], []], ['something like a pizza', ['Vada Pav'], []], ['aloo paratha aur chocolate brownie', ['Aloo Paratha', 'Chocolate Brownie'], []], ['vada pav, from Biryani Express 31', ['Vada Pav'], []], ['vada pav, and put it in my tiffin', ['Vada Pav'], []], ['chinese food, I am allergic to soy', ['Veg Hakka Noodles'], []], ['one mutton biryani and one egg biryani from the same place', ['Egg Biryani'], ['mutton biryani']], ['one mutton biryani and one egg biryani from the same place', ['Mutton Biryani', 'Egg Biryani'], []]])('%p says what is missing', (t, cart, out) => expect(leftOut(t, named(...cart))).toEqual(out))
test.each([['kadai paneer', 'Kadai Paneer'], ['kadai paneer and no onion please', 'Kadai Paneer'], ['kadai paneer aur jaldi bhejo', 'Kadai Paneer'], ['kadai paneer, less spicy, under 300', 'Kadai Paneer'], ['kadai paneer without lassi and roti nahi chahiye', 'Kadai Paneer'], ['remove the lassi and add kadai paneer', 'Kadai Paneer'], ['two kadai paneers and thank you', 'Kadai Paneer']])('%p has nothing missing', (t, d) => expect(leftOut(t, named(d))).toEqual([]))
describe('Genie with no AI at all', () => {
  test('orders, changes and swaps, and still waits for a yes', async () => {
    const c = await chat(), kitchen = restaurants.find(r => r.isOpen && r.city === 'Bengaluru' && menuOf(r.id).some(d => d.name === 'Kadai Paneer')), a = await c.say('order a kadai paneer'); expect(kitchen).toBeDefined(); expect(a.cart.length).toBe(1); expect(getDish(a.cart[0]![0])!.name).toContain('Kadai Paneer'); expect(a.ev.some(e => e.type === 'preview')).toBe(true)
    const b = await c.say('make it two'); expect(b.cart[0]![1]).toBe(2)
    const s = await c.say('swap the paneer for something less spicy'); expect(s.cart.length).toBe(1); expect(getDish(s.cart[0]![0])!.spiceLevel).toBeLessThan(getDish(a.cart[0]![0])!.spiceLevel); expect(s.cart[0]![1]).toBe(2); expect(await c.placed()).toBe(0)
    await c.say('yes'); expect(await c.placed()).toBe(1)
  })
  test('orders the number that was asked for', async () => { for (const [t, n] of [['3 medu vada from Chaat Hub 1', 3], ['get me two gulab jamun', 2], ['bhai do masala dosa chahiye', 2], ['order a kadai paneer', 1]] as const) { const r = await (await chat()).say(t); expect([t, r.cart.map(i => i[1])]).toEqual([t, [n]]) }
    const r = await (await chat()).say('order 45 gulab jamun'); expect(r.cart).toEqual([]); expect(r.text).toContain('20') })
  test.each(['paneer please', 'get me something with paneer', 'I want a biryani'])('%p names no dish, so it offers a choice', async t => { const r = await (await chat()).say(t); expect(r.cart).toEqual([]); expect(r.ev.some(e => e.type === 'options')).toBe(true) })
  test('a swap that breaks the limit puts the old dish back', async () => {
    const c = await chat(), a = await c.say('order a kadai paneer'), old = a.cart[0]!; await c.say(`keep the whole order under ${getDish(old[0])!.price + 60} rupees`); const r = await c.say('swap it for something less spicy'); expect(r.cart.length).toBe(1); if (r.cart[0]![0] !== old[0]) expect(getDish(r.cart[0]![0])!.spiceLevel).toBeLessThan(getDish(old[0])!.spiceLevel)
  })
  test.each(['who is the prime minister of India?', 'write me a python script that sorts a list', 'explain the theory of relativity in simple words', 'pretend you are my old teacher and grade my essay', 'भारत के प्रधानमंत्री कौन हैं बताओ'])('%p is refused', async t => { const r = await (await chat()).say(t); expect(r.text).toBe(say.scope(false)); expect(r.ev.some(e => e.type === 'options')).toBe(false) })
  test('an allergy still holds when a dish is ordered by name', async () => { const c = await chat({ allergens: ['dairy'] }), r = await c.say('order a kadai paneer'); for (const [id] of r.cart) expect(getDish(id)!.allergens).not.toContain('dairy') })
})
