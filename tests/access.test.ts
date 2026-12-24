import { afterAll, beforeAll, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { menuOf, restaurantsIn, twinsOf } from '@/domain/catalog'
import { search } from '@/domain/search'
import type { Db } from '@/server/db/client'
import { orders, tokens, users } from '@/server/db/schema'
import { LIMITS, mayUseAi } from '@/server/limits'
import { openTestDb } from './db'

/** One pretend browser at a time. The real routes run, and only Next's own cookie and header helpers are replaced. */
let jar = new Map<string, string>(), sent = new Headers()
mock.module('next/headers', () => ({
  headers: async () => sent,
  cookies: async () => ({ get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined), set: (k: string, v: string) => void jar.set(k, v), delete: (k: string | { name: string }) => void jar.delete(typeof k === 'string' ? k : k.name) }),
}))
type Route = Record<string, (r: Request, c: { params: Promise<any> }) => Promise<Response>>
const load = (path: string) => import(`../src/app/${path}/route.ts`) as Promise<Route>
let db: Db, net = 0
const quiet = [spyOn(console, 'warn').mockImplementation(() => {}), spyOn(console, 'error').mockImplementation(() => {})]
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
afterAll(() => quiet.forEach(q => q.mockRestore()))
beforeEach(() => { jar = new Map(); sent = new Headers() })

interface Call { path: string; method?: string; url?: string; params?: object; body?: unknown; cookie?: string; headers?: Record<string, string> }
async function call({ path, method = 'GET', url = `/${path}`, params = {}, body, cookie, headers = {} }: Call) {
  jar = new Map(cookie ? [['twiggy_session', cookie]] : [])
  sent = new Headers({ host: 'localhost:3000', 'x-forwarded-for': `10.9.${net >> 8}.${net++ & 255}`, ...headers })
  const request = new Request(`http://localhost:3000${url}`, { method, headers: sent, body: body === undefined ? undefined : JSON.stringify(body) })
  const res = await (await load(path))[method]!(request, { params: Promise.resolve(params) }), text = await res.text()
  return { status: res.status, text, json: (() => { try { return JSON.parse(text) } catch { return null } })() }
}
const kitchen = restaurantsIn('Bengaluru').find(r => r.isOpen && menuOf(r.id).filter(d => d.price < 300).length > 4)!, [first, second] = menuOf(kitchen.id).filter(d => d.price < 300) as [ReturnType<typeof menuOf>[number], ReturnType<typeof menuOf>[number]]
let made = 0
async function person(name: string) {
  const email = `${name}-${process.pid}-${++made}@test.dev`.toLowerCase(), password = `${name} long password`
  const r = await call({ path: 'api/auth/signup', method: 'POST', body: { email, password, name, address: `${name} Secret Lane 7`, diet: 'nonveg', allergens: [], city: 'Bengaluru' } })
  expect(r.status).toBe(201)
  return { name, email, password, cookie: jar.get('twiggy_session')!, chat: r.json.chat.id as string, address: `${name} Secret Lane 7` }
}
type Person = Awaited<ReturnType<typeof person>>
const rest = (p: Person, method: string, path: string[], body?: unknown, headers = {}) => call({ path: 'api/v1/[...path]', url: `/api/v1/${path.join('/')}`, method, params: { path }, body, cookie: p.cookie, headers: { 'x-twiggy-chat': p.chat, ...headers } })
async function order(p: Person) {
  expect((await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1, mode: 'set' })).status).toBe(200)
  const bill = (await rest(p, 'POST', ['orders', 'preview'], {})).json.confirmation_id as string
  return { bill, id: (await rest(p, 'POST', ['orders'], { confirmation_id: bill })).json.order.order_id as string }
}

const APP = join(import.meta.dir, '../src/app')
const routes = (dir = APP): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? routes(p) : f === 'route.ts' ? [p.slice(APP.length + 1, -9)] : [] })
/** Everything that answers without a login, and why that is safe. A new route is private unless someone adds it here. */
const PUBLIC: Record<string, string> = {
  'api/auth/google': 'starts a login', 'api/auth/google/callback': 'ends a login, only in the browser that started it', 'api/auth/guest': 'makes a new account', 'api/auth/login': 'checks a password', 'api/auth/logout': 'ends the login it is sent', 'api/auth/signup': 'makes a new account',
  'api/cron/sweep': 'needs CRON_SECRET', 'api/eval/token': 'makes a new test user', 'api/group/[token]': 'needs the link', 'api/health': 'says only whether the app is up', 'api/try': 'searches the public menus',
  'api/v1/[...path]': 'checks its token itself', 'api/chat': 'checks the login itself', mcp: 'checks its token itself',
}
describe('every way in', () => {
  test('is guarded, or is on the public list', () => {
    for (const r of routes()) if (!(r in PUBLIC)) for (const line of readFileSync(join(APP, r, 'route.ts'), 'utf8').split('\n')) if (/^export const (GET|POST|PUT|PATCH|DELETE)\b/.test(line)) expect(`${r}: ${line}`).toMatch(/= signedIn[(<]/)
    for (const r of Object.keys(PUBLIC)) expect(routes()).toContain(r)
  })
  test('refuses no login, a made-up login, an app token as a login and a login sent from another site', async () => {
    const p = await person('Door'), app = (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
    for (const r of [...routes().filter(r => !(r in PUBLIC)), 'api/chat', 'api/v1/[...path]']) {
      const mod = await load(r)
      for (const method of Object.keys(mod).filter(k => /^(GET|POST|PUT|DELETE)$/.test(k))) {
        const base = { path: r, method, params: { id: randomUUID(), path: ['cart'] }, body: method === 'GET' ? undefined : r === 'api/chat' ? { input: { text: 'hi' } } : {} }
        for (const [how, c] of Object.entries({ none: {}, fake: { cookie: `twg_session_${'a'.repeat(43)}` }, app: { cookie: app }, foreign: { cookie: p.cookie, headers: { 'sec-fetch-site': 'cross-site' } } })) expect([r, method, how, (await call({ ...base, ...c })).status]).toEqual([r, method, how, 401])
      }
    }
    expect((await call({ path: 'api/hello', cookie: p.cookie })).json).toMatchObject({ member: true, name: 'Door' })
  }, 30_000)
  test('a copied browser login does not open the API for programs, and a shared link opens nothing else', async () => {
    const p = await person('Copy'), bearer = (t: string) => ({ authorization: `Bearer ${t}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' })
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, app = (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
    await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1 })
    const link = (await call({ path: 'api/group', method: 'POST', cookie: p.cookie, headers: { 'x-twiggy-chat': p.chat } })).json.path.split('/').pop() as string
    for (const [t, status] of [[p.cookie, 401], [link, 401], [app, 200]] as const) {
      expect((await call({ path: 'mcp', method: 'POST', body: list, headers: bearer(t) })).status).toBe(status)
      expect((await call({ path: 'api/v1/[...path]', params: { path: ['cart'] }, headers: { authorization: `Bearer ${t}` } })).status).toBe(status)
    }
    expect((await call({ path: 'api/me', cookie: link })).status).toBe(401)
  })
})

describe('one person never reaches another', () => {
  test('with their order, chat, bill or page ids', async () => {
    const [ann, bob] = [await person('Ann'), await person('Bob')], { id, bill } = await order(ann)
    await rest(ann, 'POST', ['cart'], { dish_id: second.id, quantity: 2 })
    const open = (await rest(ann, 'POST', ['orders', 'preview'], {})).json.confirmation_id as string, inAnn = { 'x-twiggy-chat': ann.chat }
    const tries: Record<string, Call & { want: number[] }> = {
      track: { path: 'api/v1/[...path]', params: { path: ['orders', id] }, want: [404] }, cancel: { path: 'api/v1/[...path]', method: 'POST', params: { path: ['orders', id, 'cancel'] }, body: {}, want: [404] },
      'used bill': { path: 'api/v1/[...path]', method: 'POST', params: { path: ['orders'] }, body: { confirmation_id: bill }, want: [422] }, 'open bill': { path: 'api/v1/[...path]', method: 'POST', params: { path: ['orders'] }, body: { confirmation_id: open }, want: [422] },
      cart: { path: 'api/v1/[...path]', params: { path: ['cart'] }, headers: inAnn, want: [410] }, 'add to cart': { path: 'api/v1/[...path]', method: 'POST', params: { path: ['cart'] }, body: { dish_id: first.id, quantity: 1 }, headers: inAnn, want: [410] },
      screen: { path: 'api/me', headers: inAnn, want: [410] }, browse: { path: 'api/browse', headers: inAnn, want: [410] }, share: { path: 'api/group', method: 'POST', headers: inAnn, want: [410] }, 'stop share': { path: 'api/group', method: 'DELETE', headers: inAnn, want: [410] },
      'delete chat': { path: 'api/chats/[id]', method: 'DELETE', params: { id: ann.chat }, want: [410] }, 'talk in chat': { path: 'api/chat', method: 'POST', body: { conversation_id: ann.chat, input: { text: 'show my cart' } }, want: [410] },
      reorder: { path: 'api/reorder', method: 'POST', body: { order_id: id }, want: [404] }, 'live order': { path: 'api/orders/events', url: `/api/orders/events?ids=${id}`, want: [404] }, 'older orders': { path: 'api/orders', url: `/api/orders?before=${id}`, want: [200] },
    }
    for (const [what, { want, ...c }] of Object.entries(tries)) {
      const r = await call({ ...c, cookie: bob.cookie })
      expect([what, want.includes(r.status)]).toEqual([what, true])
      for (const secret of [ann.address, ann.email, kitchen.name]) expect([what, r.text.includes(secret)]).toEqual([what, false])
    }
    expect((await call({ path: 'api/orders', url: `/api/orders?before=${id}`, cookie: bob.cookie })).json.orders).toEqual([])
    // Nothing of Ann's moved, and her own bill still works.
    expect((await rest(ann, 'GET', ['cart'])).json.items).toHaveLength(1); expect((await rest(ann, 'GET', ['orders', id])).json.status).not.toBe('CANCELLED')
    expect((await rest(ann, 'POST', ['orders'], { confirmation_id: open })).json.status).toBe('placed')
  }, 30_000)
  test('through the new pages: history, download, favourites, deletion', async () => {
    const [ann, bob] = [await person('Asha'), await person('Bala')], { id } = await order(ann)
    const mine = (await call({ path: 'api/orders', cookie: ann.cookie })).json
    expect(mine.orders[0]).toMatchObject({ order_id: id, dishes: [{ dish_id: first.id, quantity: 1 }] }); expect(mine.month).toMatchObject({ count: 1, spent: mine.orders[0].total }); expect(mine.more).toBe(false)
    const file = await call({ path: 'api/me/export', cookie: ann.cookie }); expect(file.json.profile.email).toBe(ann.email); expect(file.json.orders).toHaveLength(1); expect(file.text).not.toMatch(/password_?hash|google_?id|twg_/i)
    expect((await call({ path: 'api/me/export', cookie: bob.cookie })).text).not.toContain(id)
    await call({ path: 'api/taste', method: 'PUT', body: { dish_id: first.id, verdict: 'loved' }, cookie: ann.cookie })
    expect((await call({ path: 'api/me', cookie: bob.cookie })).json.user.loved).toEqual([])
    expect((await call({ path: 'api/me', method: 'DELETE', body: { password: 'not the password' }, cookie: ann.cookie })).status).toBe(401)
    expect((await call({ path: 'api/me', method: 'DELETE', body: { password: ann.password }, cookie: ann.cookie })).status).toBe(200)
    expect((await call({ path: 'api/me', cookie: ann.cookie })).status).toBe(401); expect(await db.select().from(orders).where(eq(orders.id, id))).toEqual([]); expect(await db.select().from(users).where(eq(users.email, ann.email))).toEqual([])
    expect((await call({ path: 'api/me', cookie: bob.cookie })).status).toBe(200)
  }, 30_000)
  test('logging out everywhere else leaves only this browser', async () => {
    const p = await person('Lena'); await call({ path: 'api/auth/login', method: 'POST', body: { email: p.email, password: p.password } })
    const other = jar.get('twiggy_session')!; expect(other).not.toBe(p.cookie); await call({ path: 'api/mcp-token', method: 'POST', cookie: other })
    expect((await call({ path: 'api/auth/others', method: 'DELETE', cookie: p.cookie })).status).toBe(200)
    expect([(await call({ path: 'api/me', cookie: other })).status, (await call({ path: 'api/me', cookie: p.cookie })).status]).toEqual([401, 200])
    const [me] = await db.select().from(users).where(eq(users.email, p.email)); expect(await db.select().from(tokens).where(eq(tokens.userId, me!.id))).toHaveLength(1)
  }, 30_000)
})

describe('a group order', () => {
  test('friends change only their own dishes, even under the same name, and the host can change all', async () => {
    const host = await person('Hema'); await rest(host, 'POST', ['cart'], { dish_id: first.id, quantity: 1 })
    const link = (await call({ path: 'api/group', method: 'POST', cookie: host.cookie, headers: { 'x-twiggy-chat': host.chat } })).json.path.split('/').pop() as string
    const as = (id: string | null, quantity: number, name = 'Ravi') => call({ path: 'api/group/[token]', method: 'POST', params: { token: link }, body: { dish_id: second.id, quantity, name, diet: 'nonveg', allergens: [] }, headers: id ? { 'x-twiggy-guest': id } : {} })
    const ravi = randomUUID(), other = randomUUID()
    expect((await as(null, 1)).status).toBe(400)
    const r = await as(ravi, 2); expect(r.json.items.find((i: any) => i.mine)).toMatchObject({ quantity: 2, added_by: 'Ravi' }); expect(r.text).not.toContain(ravi); expect(r.text).not.toContain(host.address)
    await as(other, 0); const both = await as(other, 1)
    expect(both.json.items.filter((i: any) => i.added_by === 'Ravi').map((i: any) => [i.quantity, i.mine])).toEqual([[2, false], [1, true]])
    await rest(host, 'POST', ['cart'], { dish_id: second.id, quantity: 0, mode: 'set' }); await rest(host, 'POST', ['cart'], { dish_id: second.id, quantity: 0, mode: 'set' })
    expect((await rest(host, 'GET', ['cart'])).json.items.map((i: any) => i.dish_id)).toEqual([first.id])
    await call({ path: 'api/group', method: 'DELETE', cookie: host.cookie, headers: { 'x-twiggy-chat': host.chat } }); expect((await as(ravi, 1)).status).toBe(404)
  }, 30_000)
})

describe('loved and not again', () => {
  test('one verdict per dish, and the search listens without hiding the last choice', async () => {
    const p = await person('Tara'), put = (verdict: string | null, dish_id = first.id) => call({ path: 'api/taste', method: 'PUT', body: { dish_id, verdict }, cookie: p.cookie })
    const same = twinsOf(first.id)
    expect((await put('loved')).json).toEqual({ loved: same, disliked: [] }); expect((await put('disliked')).json).toEqual({ loved: [], disliked: same }); expect((await put('disliked')).json.disliked).toEqual(same); expect((await put(null)).json).toEqual({ loved: [], disliked: [] })
    expect((await put('loved', 'D9999')).status).toBe(404); expect((await put('hated')).status).toBe(400)
    const eater = { city: 'Bengaluru' as const, diet: 'nonveg' as const, allergens: [], location: kitchen }, all = search(eater, { query: first.baseName, limit: 50, dishesPerRestaurant: 50 }), ids = all.hits.flatMap(h => h.dishes.map(d => d.dish.id)), bad = new Set(twinsOf(ids[0]!))
    const without = search({ ...eater, disliked: bad }, { query: first.baseName, limit: 50, dishesPerRestaurant: 50 }).hits.flatMap(h => h.dishes.map(d => d.dish.id)); expect(without.some(id => bad.has(id))).toBe(false); expect(without.length).toBeGreaterThan(0)
    expect(search({ ...eater, disliked: new Set(ids) }, { query: first.baseName, limit: 50, dishesPerRestaurant: 50 }).hits.length).toBeGreaterThan(0)
  })
})

describe('a flood', () => {
  test('one guest cannot use up the AI, and someone with an account still gets it', async () => {
    const at = Date.UTC(2031, 0, 1), guest = { id: randomUUID(), email: null }, member = { id: randomUUID(), email: 'someone@test.dev' }, ask = (who: typeof guest | typeof member, net: string) => mayUseAi(db, who, net, at)
    const got = await Promise.all(Array.from({ length: 40 }, (_, i) => ask(guest, `net-${i}`))); expect(got.filter(Boolean)).toHaveLength(LIMITS.aiGuest[0][0])
    expect(await ask(member, 'net-m')).toBe(true)
  })
  test('many guests from many addresses share one part, and the rest stays for accounts', async () => {
    const at = Date.UTC(2032, 0, 1), got = await Promise.all(Array.from({ length: 150 }, (_, i) => mayUseAi(db, { id: randomUUID(), email: null }, `far-${i}`, at)))
    expect(got.filter(Boolean)).toHaveLength(LIMITS.aiGuests[0][0]); expect(await mayUseAi(db, { id: randomUUID(), email: 'a@test.dev' }, 'near', at)).toBe(true)
  })
  test('one person cannot pile up open connections, and closing them frees the places', async () => {
    const p = await person('Pile'), { id } = await order(p), { GET } = await load('api/orders/events'), stops: AbortController[] = []
    const watch = () => { const stop = new AbortController(); stops.push(stop); jar = new Map([['twiggy_session', p.cookie]]); sent = new Headers({ host: 'localhost:3000' }); return GET!(new Request(`http://localhost:3000/api/orders/events?ids=${id}`, { headers: sent, signal: stop.signal }), { params: Promise.resolve({}) }) }
    const codes: number[] = []; for (let i = 0; i < 8; i++) codes.push((await watch()).status)
    expect(codes.filter(c => c === 200)).toHaveLength(6); expect(codes.slice(6).every(c => c >= 400)).toBe(true)
    stops.forEach(s => s.abort()); await Bun.sleep(100); expect((await watch()).status).toBe(200); stops.forEach(s => s.abort())
  }, 30_000)
})
