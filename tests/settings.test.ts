import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test'
import { readUtterance } from '@/domain/utterance'
import { settingsIn, wantsPlace } from '@/server/agent/quick'
import { runTurn } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import { cancelOrder } from '@/server/commerce'
import type { Db } from '@/server/db/client'
import { carts, changes, coupons, orderEvents, orders, referrals, users } from '@/server/db/schema'
import { askForChange, CHANGE_MS } from '@/server/profile'
import { codeOf, newCode, readCode, settleAll, settleReferrals } from '@/server/referrals'
import { CITY_CENTRES, travelMinutes } from '@/domain/geo'
import { schedule } from '@/domain/lifecycle'
import { REFERRAL } from '@/domain/offers'
import { riderKmph } from '@/domain/traffic'
import { getDish, menuOf } from '@/domain/catalog'
import { call, first, HOME, kitchen, mcp, person, rest, useTool, type Person } from './browser'
import { googlePerson } from './google-login'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
spyOn(console, 'warn').mockImplementation(() => {})
const shopper = async (p: Pick<Person, 'cookie'>) => (await authenticate(db, p.cookie))!
const idOf = async (p: Pick<Person, 'cookie'>) => (await authenticate(db, p.cookie))!.user.id
const agent = async (p: Pick<Person, 'cookie'>) => (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
const me = async (p: Pick<Person, 'cookie'>) => (await call({ path: 'api/me', cookie: p.cookie })).json
const decide = (p: Pick<Person, 'cookie'>, body: object) => call({ path: 'api/change', method: 'POST', cookie: p.cookie, body })
const at = (p: Pick<Person, 'cookie'>, method: string, body: object) => call({ path: 'api/place', method, cookie: p.cookie, body })
const pune = CITY_CENTRES.Pune

test('the download holds what these features keep, and none of the secrets', async () => {
  const p = await person('Whole'); await at(p, 'PUT', { address: '12 Test Lane', recipient: 'Amma', ...pune }); const r = await call({ path: 'api/me/export', cookie: p.cookie }), { profile, connected_apps, invitation_coupons } = r.json
  expect(profile.delivering_to).toBe('Amma'); expect(profile.saved_addresses[0]).toMatchObject({ address: '12 Test Lane', city: 'Pune' }); expect([connected_apps, invitation_coupons]).toEqual([[], []]); expect(JSON.stringify(r.json)).not.toMatch(/twg_|hash|deviceKey/i)
})
describe('an agent changes settings', () => {
  test('nothing changes before Apply, not even what is safer, and old and new are both on the page', async () => {
    const p = await person('Safe', { diet: 'veg', allergens: ['peanut'], budget: 500 }), t = await agent(p), was = (await me(p)).user
    const r = await useTool(t, 'update_profile', { name: 'Safer', add_allergies: ['milk'], remove_allergies: ['peanut'], diet: 'nonveg', kitchen: 'pure_veg', budget: 300, like_dishes: [first.id] }); expect(r.data).not.toHaveProperty('changed'); expect(r.data.waiting_for_user).toEqual(['name', 'diet', 'allergies', 'kitchen', 'budget', 'liked dishes']); expect(r.data.message).toContain('NOT changed yet')
    expect((await me(p)).user).toEqual(was); expect((await useTool(t, 'get_profile')).data).toMatchObject({ name: 'Safe', diet: 'veg', budget: 500, allergies: ['peanut'], liked: [] })
    const { change } = await me(p); expect(r.data.approve_at).toEndWith(change.id); expect(change.names).toEqual({ [first.id]: first.name })
    expect(Object.fromEntries(change.lines.map((l: any) => [l.line, [Object.values(l.before)[0], Object.values(l.after)[0]]]))).toEqual({ name: ['Safe', 'Safer'], diet: ['veg', 'nonveg'], allergens: [['peanut'], ['dairy']], kitchen: [was.kitchen, 'pure_veg'], budget: [500, 300], marks: [{ [first.id]: null }, { [first.id]: 'loved' }] })
    // Only the lines that were ticked change.
    expect((await decide(p, { id: change.id, allow: ['budget', 'marks'] })).status).toBe(200); const now = await me(p); expect(now.user).toMatchObject({ name: 'Safe', diet: 'veg', budget: 300, allergens: ['peanut'] }); expect(now.user.loved).toContain(first.id); expect(now.change).toBeNull(); expect((await decide(p, { id: change.id, allow: ['diet'] })).status).toBe(404)
  })
  test('a stricter food rule holds for the cart in use while it waits, and a looser one does not', async () => {
    const nut = menuOf(kitchen.id).find(d => d.allergens.length)!, p = await person('Waits'), t = await agent(p), add = () => useTool(t, 'add_to_cart', { dish_id: nut.id, quantity: 1, mode: 'set' }); expect((await add()).bad).toBe(false); const old = (await useTool(t, 'preview_order')).data.confirmation_id
    await useTool(t, 'update_profile', { add_allergies: [nut.allergens[0]] }); expect((await me(p)).user.allergens).toEqual([]); expect((await add()).data.error.code).toBe('ALLERGEN'); expect((await useTool(t, 'place_order', { confirmation_id: old })).bad).toBe(true)
    const q = await person('Loose', { allergens: [nut.allergens[0]] }), u = await agent(q); await useTool(u, 'update_profile', { remove_allergies: [nut.allergens[0]], diet: 'nonveg' }); expect((await useTool(u, 'add_to_cart', { dish_id: nut.id, quantity: 1 })).data.error.code).toBe('ALLERGEN')
  })
  test('a refused or withdrawn rule leaves the cart as it was, and an accepted one lives on in the profile', async () => {
    const nut = menuOf(kitchen.id).find(d => d.allergens.length)!, nuts = nut.allergens[0]!, add = (t: string) => useTool(t, 'add_to_cart', { dish_id: nut.id, quantity: 1, mode: 'set' }), cartOf = async (id: string) => (await db.select().from(carts).where(eq(carts.userId, id)))[0]!
    const p = await person('Undo'), t = await agent(p), id = await idOf(p); await add(t); await db.update(carts).set({ avoidAllergens: ['soy'], kitchen: 'no_meat' }).where(eq(carts.userId, id))
    await useTool(t, 'update_profile', { add_allergies: [nuts], kitchen: 'pure_veg', diet: 'jain' }); expect(await cartOf(id)).toMatchObject({ diet: 'jain', kitchen: 'pure_veg', avoidAllergens: [nuts, 'soy'].sort() })
    await decide(p, { id: (await me(p)).change.id, allow: [] }); expect(await cartOf(id)).toMatchObject({ diet: null, kitchen: 'no_meat', avoidAllergens: ['soy'] })
    // The app takes back a part, and asks for a milder diet than before.
    await useTool(t, 'update_profile', { add_allergies: [nuts], diet: 'jain' }); await useTool(t, 'update_profile', { remove_allergies: [nuts], diet: 'veg' }); expect(await cartOf(id)).toMatchObject({ diet: 'veg', avoidAllergens: ['soy'] })
    await decide(p, { id: (await me(p)).change.id, allow: ['diet'] }); expect((await me(p)).user.diet).toBe('veg'); expect(await cartOf(id)).toMatchObject({ diet: null, avoidAllergens: ['soy'] })
    // Only one of two lines is accepted. The other one is gone from the cart too.
    await useTool(t, 'update_profile', { add_allergies: [nuts], kitchen: 'pure_veg' }); await decide(p, { id: (await me(p)).change.id, allow: ['allergens'] }); expect(await cartOf(id)).toMatchObject({ kitchen: 'no_meat', avoidAllergens: ['soy'] }); expect((await add(t)).data.error.code).toBe('ALLERGEN')
  })
  test('questions, answers and cart edits at the same moment never block each other and leave no rule behind', async () => {
    const dish = menuOf(kitchen.id).find(d => !d.allergens.length && d.vegType === 'veg')!, p = await person('Race'), t = await agent(p), id = await idOf(p)
    for (let round = 0; round < 4; round++) {
      await useTool(t, 'update_profile', { kitchen: 'no_meat', add_allergies: ['soy'] }); const { change } = await me(p)
      const all = await Promise.all([useTool(t, 'update_profile', { diet: 'jain' }), decide(p, { id: change.id, allow: [] }), useTool(t, 'add_to_cart', { dish_id: dish.id, quantity: 1, mode: 'set' }), useTool(t, 'update_profile', { add_allergies: ['egg'] }), useTool(t, 'preview_order')])
      expect(JSON.stringify(all)).not.toMatch(/on our side|UNAVAILABLE/); expect([200, 404]).toContain(all[1].status)
      const last = (await me(p)).change; if (last) expect((await decide(p, { id: last.id, allow: [] })).status).toBe(200)
      expect((await db.select().from(carts).where(eq(carts.userId, id)))[0]).toMatchObject({ diet: null, kitchen: null, avoidAllergens: [] }); expect((await me(p)).user).toMatchObject({ diet: 'nonveg', kitchen: 'any', allergens: [] })
    }
  })
  test('adding and removing at once is one line, and what the person changed themselves is not undone', async () => {
    const p = await person('Half', { allergens: ['peanut'] }), t = await agent(p), id = await idOf(p); expect((await useTool(t, 'update_profile', { add_allergies: ['egg'], remove_allergies: ['peanut'] })).data.waiting_for_user).toEqual(['allergies'])
    await db.update(users).set({ allergens: ['peanut', 'soy'] }).where(eq(users.id, id)); await useTool(t, 'update_profile', { add_allergies: ['fish'] }); const { change } = await me(p); expect(change.lines[0]).toMatchObject({ before: { allergens: ['peanut', 'soy'] } }); expect(change.lines[0].after.allergens.sort()).toEqual(['fish', 'peanut', 'soy'])
    await decide(p, { id: change.id, allow: ['allergens'] }); expect((await me(p)).user.allergens.sort()).toEqual(['fish', 'peanut', 'soy'])
  })
  test('nobody but the person can say yes: not the agent, not someone else, not an old page', async () => {
    const p = await person('Only', { diet: 'veg' }), b = await person('Other'), t = await agent(p); await useTool(t, 'update_profile', { diet: 'nonveg' }); const one = (await me(p)).change.id
    expect((await decide({ cookie: t }, { id: one, allow: ['diet'] })).status).toBe(401); expect((await decide(b, { id: one, allow: ['diet'] })).status).toBe(404); expect((await call({ path: 'api/change', method: 'POST', cookie: p.cookie, key: null, body: { id: one, allow: ['diet'] } })).status).toBe(401)
    // The agent asks for more after the page was opened. A yes to the old page must not count for the new question.
    await useTool(t, 'update_profile', { budget: 90_000 }); expect((await me(p)).change.id).not.toBe(one)
    const id = await idOf(p); await db.update(users).set({ budget: 100 }).where(eq(users.id, id)); await useTool(t, 'update_profile', { budget: 90_000 }); expect((await decide(p, { id: one, allow: ['diet'] })).status).toBe(404)
    const two = (await me(p)).change; expect(two.lines.map((l: any) => l.line).sort()).toEqual(['budget', 'diet']); await db.update(users).set({ budget: 200 }).where(eq(users.id, id)); expect((await decide(p, { id: two.id, allow: ['budget'] })).json.code ?? (await decide(p, { id: two.id, allow: ['budget'] })).json.error?.code).toBe('CONFLICT'); expect((await me(p)).user.diet).toBe('veg')
  })
  test('a question ends after ten minutes, and a no changes nothing', async () => {
    const p = await person('Slow', { diet: 'veg' }), id = await idOf(p); await askForChange(db, await shopper(p), { diet: 'nonveg' }, new Date(Date.now() - CHANGE_MS - 1000)); expect((await me(p)).change).toBeNull(); const [old] = await db.select().from(changes).where(eq(changes.userId, id)); expect((await decide(p, { id: old!.id, allow: ['diet'] })).status).toBe(404)
    await askForChange(db, await shopper(p), { diet: 'nonveg' }); expect((await decide(p, { id: (await me(p)).change.id, allow: [] })).status).toBe(200); expect([(await me(p)).user.diet, (await me(p)).change]).toEqual(['veg', null])
  })
  test('a new address needs the person and a location, and an open bill stops working', async () => {
    const p = await person('Move'), t = await agent(p); await useTool(t, 'add_to_cart', { dish_id: first.id, quantity: 1 }); const bill = (await useTool(t, 'preview_order')).data.confirmation_id
    expect((await useTool(t, 'update_profile', { address: { address: '12 Hill Road, near the park', city: 'Pune', recipient: 'Ma' } })).data.waiting_for_user).toEqual(['address']); expect((await me(p)).user.address).toBe(p.address)
    const { id } = (await me(p)).change, place = { address: '12 Hill Road, near the park', recipient: 'Ma', ...pune }
    expect((await decide(p, { id, allow: ['address'] })).status).toBe(422); expect((await decide(p, { id, allow: ['address'], place: { ...place, lat: 0, lng: 0 } })).status).toBe(422); expect((await decide(p, { id, allow: ['address'], place })).status).toBe(200)
    expect((await me(p)).user).toMatchObject({ city: 'Pune', recipient: 'Ma', pinned: true }); expect((await useTool(t, 'place_order', { confirmation_id: bill })).bad).toBe(true)
    const list = (await useTool(t, 'get_profile')).data.saved_places; expect(list.map((x: any) => x.city)).toEqual(['Pune', 'Bengaluru']); expect((await useTool(t, 'update_profile', { saved_place: 2 })).data.waiting_for_user).toEqual(['address']); expect((await me(p)).user.city).toBe('Pune'); expect((await decide(p, { id: (await me(p)).change.id, allow: ['address'] })).status).toBe(200); expect((await me(p)).user).toMatchObject({ address: p.address, city: 'Bengaluru' }); expect((await useTool(t, 'update_profile', { saved_place: 8 })).bad).toBe(true)
  })
  test('test tokens keep exactly the eight tools of the brief, and refuse the others', async () => {
    const { token } = await createEvalUser(db, evalProfile.parse({})), names = async (t: string) => (await mcp(t, 'tools/list')).json.result.tools.map((x: any) => x.name) as string[]
    expect((await names(token)).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'view_cart']); const r = await mcp(token, 'tools/call', { name: 'update_profile', arguments: { diet: 'nonveg' } }); expect(JSON.stringify(r.json)).toMatch(/not found|unknown/i)
    expect((await names(await agent(await person('Eleven')))).sort()).toEqual(['add_to_cart', 'cancel_order', 'get_menu', 'get_profile', 'past_orders', 'place_order', 'preview_order', 'search_restaurants', 'track_order', 'update_profile', 'view_cart'])
  })
  test('junk is refused, and likes work', async () => {
    const p = await person('Junk'), t = await agent(p); for (const bad of [{ email: 'x@y.z' }, { is_eval: true }, { pinned: true }, { budget: -5 }, { diet: 'keto' }, { name: '' }, { address: { address: 'x' } }, { address: { address: 'A long enough road', lat: 1, lng: 1 } }, { like_dishes: ['D1'] }]) expect([bad, JSON.stringify(await mcp(t, 'tools/call', { name: 'update_profile', arguments: bad }).then(r => r.json)).match(/isError":true|"error"/) !== null]).toEqual([bad, true])
    for (const [ask, want] of [[{ like_dishes: [first.id] }, [true, false]], [{ dislike_dishes: [first.id] }, [false, true]], [{ forget_dishes: [first.id] }, [false, false]]] as const) { await useTool(t, 'update_profile', ask); const { change } = await me(p); expect((await decide(p, { id: change.id, allow: ['marks'] })).status).toBe(200); const { loved, disliked } = (await me(p)).user; expect([loved.includes(first.id), disliked.includes(first.id)]).toEqual([...want]) }
    expect((await useTool(t, 'update_profile', {})).data.message).toContain('Nothing to change')
  })
})

describe('settings in the chat', () => {
  const read = (s: string) => settingsIn(s, readUtterance(s))
  test('a clear wish is read by code, and an order is never mistaken for one', () => {
    for (const [s, want] of [['add peanuts to my allergies', { add_allergies: ['peanut'] }], ['remember that I am allergic to milk', { add_allergies: ['dairy'] }], ['remove peanut from my allergies', { remove_allergies: ['peanut'] }], ["I'm no longer allergic to egg", { remove_allergies: ['egg'] }], ['set my budget to ₹1,200', { budget: 1200 }], ['please remove my budget', { budget: null }], ['change my diet to veg', { diet: 'veg' }], ['set my diet to non-vegetarian', { diet: 'nonveg' }], ['change my diet to vegan', { diet: 'veg', add_allergies: ['dairy', 'egg'] }], ['change my name to Asha Rao', { name: 'Asha Rao' }]] as const) expect([s, read(s)] as unknown).toEqual([s, want])
    for (const s of ['add a veg biryani, I have a nut allergy', 'something under my budget of 300', 'add a dessert within budget 200', 'make it veg', 'I always get the veg biryani', 'no peanuts please, I am allergic', 'set my budget to 300 for this order', 'remove the dosa', 'change the dosa to idli', 'my name is Asha', 'clear my cart']) expect([s, read(s)] as unknown).toEqual([s, null])
    for (const s of ['change my address', 'I want to change the delivery address', 'deliver to my office', 'add a new address', 'mera address badal do', 'deliver it somewhere else', 'use my current location']) expect([s, wantsPlace(s)]).toEqual([s, true])
    for (const s of ['add a dosa near my location', 'can you deliver biryani fast', 'what is my address', 'change the dosa', 'add 2 idlis']) expect([s, wantsPlace(s)]).toEqual([s, false])
  })
  const say = async (p: Person, text: string) => { const session = (await authenticate(db, p.cookie, ['session'], undefined, p.chat))!, ev: any[] = []; const model = new MockLanguageModelV4({ doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: 'stream-start', warnings: [] }, { type: 'text-start', id: '0' }, { type: 'text-delta', id: '0', delta: 'Which dish would you like?' }, { type: 'text-end', id: '0' }, { type: 'finish', finishReason: { unified: 'stop', raw: 'x' }, usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } }] as any }) }) as any }); for await (const e of runTurn({ db, token: p.cookie, session, conversationId: p.chat, models: [{ id: 'm', model }] as any }, { text })) ev.push(e); return { ev, llm: ev.at(-1).stats.llm_calls, text: ev.filter(e => e.type === 'text').map(e => e.delta).join('') } }
  test('Genie changes nothing by itself: it opens the comparison, and the address form', async () => {
    const p = await person('Chat', { diet: 'veg' }), a = await say(p, 'add peanuts to my allergies'); expect([a.llm, a.text]).toEqual([0, expect.stringContaining('Nothing is changed yet')]); expect(a.text).toContain('stricter rule'); expect(a.ev.some(e => e.type === 'compare')).toBe(true); expect((await me(p)).user.allergens).toEqual([])
    const b = await say(p, 'change my diet to non veg'); expect(b.text).not.toContain('stricter rule'); const { user, change } = await me(p); expect([user.diet, change.lines.map((l: any) => l.line)]).toEqual(['veg', ['diet', 'allergens']]); expect((await say(p, 'change my diet to veg')).ev.some(e => e.type === 'compare')).toBe(true)
    expect((await say(p, 'change my address')).ev.some(e => e.type === 'place')).toBe(true)
  })
  test('a guest who has not said where to deliver is asked before the bill', async () => {
    const r = await call({ path: 'api/auth/guest', method: 'POST', body: { diet: 'nonveg', allergens: [], city: 'Bengaluru' } }), g = { cookie: r.session!, chat: r.json.chat.id } as Person; await rest(g, 'POST', ['cart'], { dish_id: first.id, quantity: 1 })
    expect((await rest(g, 'POST', ['orders', 'preview'], {})).json).toMatchObject({ error: { code: 'ADDRESS_NEEDED' } }); const s = await say(g, 'place the order'); expect(s.ev.some(e => e.type === 'preview')).toBe(false); expect(s.ev.some(e => e.type === 'place')).toBe(true)
    expect((await at(g, 'PUT', { address: 'Flat 9, Rose Lane', ...HOME })).status).toBe(200); expect((await rest(g, 'POST', ['orders', 'preview'], {})).json.delivery_address).toContain('Flat 9, Rose Lane')
  })
})

describe('where the food goes', () => {
  test('the spot decides the city, and every bad address is refused', async () => {
    const p = await person('Spot'); for (const bad of [{ address: 'short', ...HOME }, { address: 'Long enough road 1' }, { address: 'Long enough road 1', lat: 0, lng: 0 }, { address: 'Long enough road 1', lat: 999, lng: 1 }, { address: 'Long enough road 1', lat: 28.02, lng: 73.31 }, { address: ' '.repeat(20), ...HOME }]) expect([bad, (await at(p, 'PUT', bad)).status >= 400]).toEqual([bad, true])
    expect((await at(p, 'PUT', { address: '5 Mango Street', ...pune, recipient: 'Dad' })).status).toBe(200); expect((await me(p)).user).toMatchObject({ city: 'Pune', address: '5 Mango Street', recipient: 'Dad' })
  })
  test('eight places are kept, the same one is kept once, and they can be forgotten', async () => {
    const p = await person('Many'); for (let i = 1; i <= 9; i++) await at(p, 'PUT', { address: `House ${i}, Long Street`, ...HOME }); await at(p, 'PUT', { address: 'house 9 long street', ...HOME }); const list = (await me(p)).user.places; expect(list.length).toBe(8); expect(list[0].address).toBe('house 9 long street')
    await at(p, 'DELETE', { address: 'House 5, Long Street', city: 'Bengaluru' }); expect((await me(p)).user.places.length).toBe(7)
  })
  test('an order for someone else says who gets it, and moving away clears an old bill', async () => {
    const p = await person('Gift'); await at(p, 'PUT', { address: '8 Gift Avenue', ...HOME, recipient: 'Meera' }); await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1 }); const bill = (await rest(p, 'POST', ['orders', 'preview'], {})).json; expect(bill.delivery_address).toBe('Meera, 8 Gift Avenue')
    await at(p, 'PUT', { address: '8 Gift Avenue', ...pune }); expect((await rest(p, 'POST', ['orders'], { confirmation_id: bill.confirmation_id })).status).toBe(422)
  })
})

describe('delivery time', () => {
  test('is cooking time plus the ride at that hour, and the order keeps that promise', async () => {
    const evening = new Date('2026-12-23T13:00:00Z'), night = new Date('2026-12-23T21:30:00Z'), far = { lat: HOME.lat + 0.05, lng: HOME.lng }
    expect(riderKmph('Bengaluru', evening)).toBeLessThan(riderKmph('Bengaluru', night)); expect(travelMinutes(kitchen, far, riderKmph('Bengaluru', evening))).toBeGreaterThan(travelMinutes(kitchen, far, riderKmph('Bengaluru', night)))
    const p = await person('Clock'); await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1 }); const bill = (await rest(p, 'POST', ['orders', 'preview'], {})).json, made = (await rest(p, 'POST', ['orders'], { confirmation_id: bill.confirmation_id })).json.order
    const minutes = (Date.parse(made.timeline.find((s: any) => s.status === 'DELIVERED').at) - Date.parse(made.timeline[0].at)) / 60_000; expect(Math.abs(minutes - bill.eta_minutes)).toBeLessThanOrEqual(1); expect(bill.eta_minutes).toBeGreaterThan(getDish(first.id)!.prepMinutes)
    const s = schedule(evening, 20, 15, false); expect(s.at(-1)!.at.getTime() - evening.getTime()).toBe(35 * 60_000)
  })
})

describe('inviting friends', () => {
  type G = Awaited<ReturnType<typeof googlePerson>>
  const invite = async (p: Pick<Person, 'cookie'>) => (await call({ path: 'api/referral', cookie: p.cookie })).json, use = (p: Pick<Person, 'cookie'>, code: string) => call({ path: 'api/referral', method: 'POST', cookie: p.cookie, body: { code } })
  /** An order that arrived. Written straight to the database, because real food takes half an hour. */
  const eats = async (g: G, total: number = REFERRAL.friendMin, ago = 3_600_000) => { const p = { ...g } as unknown as Person; await at(p, 'PUT', { address: 'Friend House 1', ...HOME }); await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1, mode: 'set' }); const b = (await rest(p, 'POST', ['orders', 'preview'], {})).json.confirmation_id, id = (await rest(p, 'POST', ['orders'], { confirmation_id: b })).json.order.order_id as string; await db.update(orders).set({ total }).where(eq(orders.id, id)); await db.update(orderEvents).set({ at: new Date(Date.now() - ago) }).where(eq(orderEvents.orderId, id)); return id }
  test('every code is different, easy to type, and stays the same', async () => {
    const codes = new Set(Array.from({ length: 20_000 }, () => newCode())); expect(codes.size).toBe(20_000); const p = await person('Host'), a = await invite(p); expect(a.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/); expect((await invite(p)).code).toBe(a.code); expect(a.link).toEndWith(`?ref=${a.code}`)
    expect([readCode('ab-cd 1234'), readCode('ABCDOIL1'), readCode('short'), readCode('ABCD123U')]).toEqual(['ABCD1234', 'ABCD0111', null, null])
    // Two people can never get the same one, even if the dice fall the same way.
    const b = await person('Twin'); let i = 0; expect(await codeOf(db, await idOf(b), () => (i++ ? newCode() : a.code))).not.toBe(a.code); const q = await person('Burst'), id = await idOf(q); expect(new Set(await Promise.all(Array.from({ length: 10 }, () => codeOf(db, id)))).size).toBe(1)
  })
  test('₹200 comes once the friend’s first order has arrived, works once, and is named on the bill', async () => {
    const p = await person('Earn'), { code } = await invite(p), f = await googlePerson('Friend'); expect((await use(f, code.toLowerCase())).json).toEqual({ from: 'Earn' }); expect((await invite(p)).waiting).toBe(1)
    const id = await eats(f, REFERRAL.friendMin, -3_600_000); expect((await invite(p)).earned).toBe(0); await db.update(orderEvents).set({ at: new Date(Date.now() - 1000) }).where(eq(orderEvents.orderId, id)); const mine = await invite(p); expect([mine.earned, mine.ready.length, mine.waiting]).toEqual([200, 1, 0]); expect((await invite(p)).earned).toBe(200)
    const qty = Math.ceil(700 / first.price); await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: qty, mode: 'set' }); const bill = (await rest(p, 'POST', ['orders', 'preview'], { offer_code: 'FRIEND200' })).json; expect(bill.offer).toMatchObject({ code: 'FRIEND200', saves: 200 }); const again = (await rest(p, 'POST', ['orders', 'preview'], { offer_code: 'FRIEND200' })).json
    const both = await Promise.all([bill, again].map(b => rest(p, 'POST', ['orders'], { confirmation_id: b.confirmation_id }))); expect(both.filter(r => r.json.order).length).toBeLessThanOrEqual(1); expect((await db.select().from(coupons).where(eq(coupons.userId, await idOf(p)))).length).toBe(1)
  })
  test('cheats earn nothing', async () => {
    const p = await googlePerson('Cheat'), { code } = await invite(p); expect((await use(p, code)).status).toBe(400); expect((await use(await person('Plain'), code)).status).toBe(400); expect((await use(await googlePerson('Wrong'), 'ZZZZZZZZ')).status).toBe(404)
    // The same browser, a second account. An old hand. A second invitation.
    expect((await use(await googlePerson('Self', {}, p.key), code)).json.error.code).toBe('CONFLICT'); const old = await googlePerson('Old'); await eats(old); expect((await use(old, code)).json.error.code).toBe('CONFLICT')
    const once = await googlePerson('Once'), tries = await Promise.all(Array.from({ length: 8 }, () => use(once, code))); expect(tries.filter(r => r.status === 200).length).toBe(1)
    // Too little paid, or cancelled.
    await eats(once, REFERRAL.friendMin - 1); expect((await invite(p)).earned).toBe(0); const quit = await googlePerson('Quit'); await use(quit, code); const id = await eats(quit, 900, -60_000); await db.update(orderEvents).set({ at: new Date() }).where(eq(orderEvents.orderId, id)); await db.insert(orderEvents).values({ orderId: id, status: 'CANCELLED', at: new Date() }).catch(() => cancelOrder(db, '', id)); expect((await invite(p)).earned).toBe(0)
  })
  test('ten a month at most, even when all arrive at once, and the rest wait', async () => {
    const p = await person('Star'), id = await idOf(p), { code } = await invite(p); expect(code).toBeString()
    for (let i = 0; i < 12; i++) { const f = await googlePerson(`F${i}`); await use(f, code); await eats(f) }
    await Promise.all(Array.from({ length: 6 }, () => settleReferrals(db, id))); expect((await db.select().from(coupons).where(eq(coupons.userId, id))).length).toBe(10); expect((await invite(p)).waiting).toBe(2)
    await settleAll(db, performance.now() + 20_000, new Date(Date.now() + 31 * 86_400_000)); expect((await db.select().from(coupons).where(eq(coupons.userId, id))).length).toBe(12); expect((await db.select().from(referrals).where(eq(referrals.referrerId, id))).every(r => r.settledAt)).toBe(true)
  }, 60_000)
})

