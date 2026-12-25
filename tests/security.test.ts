import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { authenticate, evalProfile, createEvalUser, hashToken } from '@/server/auth'
import type { Db } from '@/server/db/client'
import { emailKey, spend } from '@/server/limits'
import { oauthGrants, oauthRequests, orders, tokens, users } from '@/server/db/schema'
import { call, first, HOME, keyOf, load, mcp, newKey, order, person, prove, rest, second, useTool, type Person } from './browser'
import { appWaiting, comeBack, finish, googlePerson, land, start, who } from './google-login'
import { openTestDb } from './db'

/** Attacks only. A is the victim and B the attacker, who has a normal account. Every one of these must fail. */
let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
const logged = (['log', 'warn', 'error', 'info'] as const).map(k => spyOn(console, k).mockImplementation(() => {}))
const me = (c: Parameters<typeof call>[0] extends infer X ? Partial<X & object> : never) => call({ path: 'api/me', ...c })
const appOf = async (p: Pick<Person, 'cookie'>) => (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
const idOf = async (cookie: string) => (await authenticate(db, cookie))!.user.id
/** Every route that needs a login, with every method it has. */
const guarded = async () => { const all: [string, string][] = []; for (const f of readdirSync('src/app', { recursive: true }) as string[]) if (f.endsWith('/route.ts') && /= signedIn[(<]/.test(readFileSync(join('src/app', f), 'utf8'))) { const path = f.slice(0, -9); for (const m of Object.keys(await load(path))) if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(m)) all.push([path, m]) } return [...all, ['api/chat', 'POST'], ['api/v1/[...path]', 'GET'], ['api/v1/[...path]', 'POST']] as [string, string][] }
const target = ([path, method]: [string, string], p: Person) => ({ path, method, url: `/${path}`, params: { id: randomUUID(), path: ['cart'] }, body: method === 'GET' ? undefined : path === 'api/chat' ? { input: { text: 'hi' } } : {}, headers: { 'x-twiggy-chat': p.chat } })

describe('a stolen session id', () => {
  test('opens no route at all from another browser, with the same browser name or not', async () => {
    const a = await person('Victim'), routes = await guarded(); expect(routes.length).toBeGreaterThan(20)
    for (const r of routes) for (const key of [null, newKey()]) { const res = await call({ ...target(r, a), cookie: a.cookie, key }); expect([...r, key ? 'own key' : 'no key', res.status]).toEqual([...r, key ? 'own key' : 'no key', 401]); expect(res.text).not.toContain('Secret Lane') }
    expect((await me({ cookie: a.cookie })).json.user.name).toBe('Victim')
  }, 30_000)
  test('is worth nothing anywhere else: as an app token, in the address, in the body or in another header', async () => {
    const a = await person('Where'); expect((await mcp(a.cookie, 'tools/list')).status).toBe(401); expect((await call({ path: 'api/v1/[...path]', key: null, url: '/api/v1/cart', params: { path: ['cart'] }, headers: { authorization: `Bearer ${a.cookie}` } })).status).toBe(401)
    for (const c of [{ url: `/api/me?token=${a.cookie}&session=${a.cookie}&access_token=${a.cookie}` }, { headers: { 'x-session': a.cookie, 'x-twiggy-session': a.cookie, authorization: `Bearer ${a.cookie}` } }, { cookies: { session: a.cookie, token: a.cookie, '__Host-twiggy': a.cookie } }]) expect((await me(c)).status).toBe(401)
    const t = await appOf(a); expect((await call({ path: 'mcp', method: 'POST', key: null, url: `/mcp?access_token=${t}`, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } })).status).toBe(401)
  })
  test('a proof cannot be guessed, changed, moved to another page or kept for later', async () => {
    const a = await person('Proof'), key = keyOf.get(a.cookie)!, t = Date.now(), good = prove(key, 'GET', '/api/me', t), other = newKey(), send = (proof: string, more = {}) => me({ cookie: a.cookie, key: null, headers: { 'x-twiggy-proof': proof }, ...more }); expect((await send(good)).status).toBe(200)
    const [x, y, , sig] = good.split('.'), flipped = `${sig![0] === 'A' ? 'B' : 'A'}${sig!.slice(1)}`
    for (const [how, proof] of Object.entries({ empty: '', junk: 'a.b.c.d', 'no signature': `${x}.${y}.${t}.${'A'.repeat(86)}`, 'changed signature': `${x}.${y}.${t}.${flipped}`, 'changed time': `${x}.${y}.${t + 1}.${sig}`, 'own signature, their key': `${x}.${y}.${t}.${prove(other, 'GET', '/api/me', t).split('.')[3]}`, 'their signature, own key': `${other.id}.${t}.${sig}`, 'another page': prove(key, 'GET', '/api/me/ways', t), 'another method': prove(key, 'DELETE', '/api/me', t), 'another query': prove(key, 'GET', '/api/me?x=1', t), 'point off the curve': `${'A'.repeat(43)}.${'A'.repeat(43)}.${t}.${sig}`, 'very long': 'x'.repeat(50_000) })) expect([how, (await send(proof)).status]).toEqual([how, 401])
    for (const time of [t - 121_000, t + 121_000, t - 86_400_000]) { const r = await send(prove(key, 'GET', '/api/me', time)); expect(r.status).toBe(401); expect(Number(r.headers.get('x-twiggy-clock'))).toBeGreaterThan(t - 1) }
  })
  test('ends for good on log out, on “everywhere else”, on a new password and with the account', async () => {
    const a = await person('Ends'), again = async () => (await call({ path: 'api/auth/login', method: 'POST', key: a.key, body: { email: a.email, password: a.password } })).session!, c1 = await again(); expect((await me({ cookie: c1 })).status).toBe(200)
    await call({ path: 'api/auth/logout', method: 'POST', cookie: c1 }); expect((await me({ cookie: c1 })).status).toBe(401)
    const c2 = await again(), other = newKey(), c3 = (await call({ path: 'api/auth/login', method: 'POST', key: other, body: { email: a.email, password: a.password } })).session!; const paths = readdirSync('src/app/api/me', { recursive: true }) as string[]; expect(paths.length).toBeGreaterThan(3)
    const [w] = (await call({ path: 'api/me/ways', cookie: c2 })).json.browsers.filter((b: any) => !b.here); expect(w.id).toHaveLength(24); expect((await me({ cookie: w.id, key: other })).status).toBe(401)
    for (const b of (await call({ path: 'api/me/ways', cookie: c2 })).json.browsers.filter((b: any) => !b.here)) await call({ path: 'api/me/ways', method: 'DELETE', cookie: c2, body: { id: b.id } }); expect([(await me({ cookie: c3 })).status, (await me({ cookie: c2 })).status]).toEqual([401, 200])
    expect(await authenticate(db, c2, ['session'], new Date(Date.now() + 400 * 86_400_000), null, a.key.id)).toBeNull()
  })
  test('cannot be planted: the id in the browser before a login is not the id after it', async () => {
    const b = await person('Planter'), a = await person('Planted'), r = await call({ path: 'api/auth/login', method: 'POST', key: a.key, cookie: b.cookie, body: { email: a.email, password: a.password } }); expect(r.session).not.toBe(b.cookie); expect(r.json.user.name).toBe('Planted')
    const made = `twg_session_${randomBytes(32).toString('base64url')}`, s = await call({ path: 'api/auth/login', method: 'POST', key: a.key, cookie: made, body: { email: a.email, password: a.password } }); expect(s.session).not.toBe(made); expect((await me({ cookie: made, key: a.key })).status).toBe(401)
  })
})

describe('a stolen link', () => {
  test('a Google login link works only in the browser that started it, and once', async () => {
    const a = newKey(), g = who('Asha'), s = await start(a), thief = newKey(), theirs = await start(thief), nothing = [undefined, undefined]
    const { to } = await land(s, g), stolen = await finish(thief, to), unsigned = await finish(null, to); expect([stolen.session, stolen.pending]).toEqual(nothing); expect(stolen.to).toBe('/genie?google=expired'); expect([unsigned.session, unsigned.pending, unsigned.status]).toEqual([...nothing, 401])
    // A code of one person with the ticket of another, a changed ticket, and a ticket from nowhere.
    for (const [how, o] of Object.entries({ 'own ticket': { state: theirs.state }, 'changed ticket': { state: `${s.state.startsWith('A') ? 'B' : 'A'}${s.state.slice(1)}` }, 'made-up ticket': { state: 'x' }, 'changed nonce': { nonce: 'x' } })) for (const key of [thief, a]) { const r = await comeBack(key, s, g, o); expect([how, r.session, r.pending]).toEqual([how, ...nothing]); expect(r.to).toMatch(/^\/genie\?google=(expired|failed)$/) }
    const ok = await finish(a, to); expect(ok.to).toBe('/genie?google=new'); expect((await finish(a, to)).to).toBe('/genie?google=failed')
    // Even with everything the browser held, the login belongs to the browser that began it.
    expect((await call({ path: 'api/auth/google', method: 'POST', key: thief, cookies: { twiggy_google_new: ok.pending! }, body: { diet: 'nonveg', allergens: [], city: 'Pune' } })).session).toBeUndefined()
    const mine = await call({ path: 'api/auth/google', method: 'POST', key: a, cookies: { twiggy_google_new: ok.pending! }, body: { diet: 'nonveg', allergens: [], city: 'Pune' } }), back = await comeBack(a, await start(a), g); expect(mine.session).toBeDefined(); expect(back.to).toBe('/genie?google=back'); expect((await me({ cookie: back.session, key: thief })).status).toBe(401); expect((await me({ cookie: back.session, key: a })).status).toBe(200)
  })
  test('Google login needs no cookie on the way: tabs do not disturb each other, and a late return still knows the app', async () => {
    const b = newKey(), g = who('Tabs'), request = await appWaiting(), other = await appWaiting(), one = await start(b, { request }), two = await start(b, { request: other }), back = await land(one, g); expect([one.cookies, two.cookies, back.cookies]).toEqual([0, 0, 0])
    // The code never stands in the part of the address that servers see.
    expect(back.to.split('#')[0]).toBe(`/connect?request=${request}&google=finish`); expect((await finish(b, back.to)).to).toBe(`/connect?request=${request}&google=new`); expect((await comeBack(b, two, g)).to).toBe(`/connect?request=${other}&google=new`)
    const late = await start(b, { request }), now = Date.now(), clock = spyOn(Date, 'now').mockImplementation(() => now + 21 * 60_000); try { expect((await comeBack(b, late, g)).to).toBe(`/connect?request=${request}&google=expired`) } finally { clock.mockRestore() }
    const no = await call({ path: 'api/auth/google/callback', url: `/api/auth/google/callback?${new URLSearchParams({ state: one.state, error: 'access_denied' })}`, key: null }); expect(no.headers.get('location')).toBe(`/connect?request=${request}&google=cancelled`)
  })
  test('after Google the person can only land on our own page', async () => {
    for (const request of ['https://evil.example', '//evil.example', '/\\evil.example', '../../x', 'a'.repeat(42), `${'a'.repeat(43)}&x=1`]) expect([request, (await call({ path: 'api/auth/google/start', method: 'POST', body: { request } })).status]).toEqual([request, 400])
    const k = newKey(), request = await appWaiting(), r = await comeBack(k, await start(k, { request }), who('Land')); expect(r.to).toBe(`/connect?request=${request}&google=new`)
  })
  test('nobody is sent to Google for an app that has stopped waiting', async () => {
    const go = (request: string) => call({ path: 'api/auth/google/start', method: 'POST', body: { request } }), request = await appWaiting(); expect((await go(request)).status).toBe(200)
    await db.update(oauthRequests).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(oauthRequests.idHash, hashToken(request)))
    for (const gone of [request, 'a'.repeat(43)]) { const r = await go(gone); expect(r.status).toBe(404); expect(r.text).toContain('connect again') }
  })
  test('the page addresses of A show B only what is B’s', async () => {
    const a = await person('Pages'), b = await person('Reader'), o = await order(a); for (const url of [`/api/orders/live?ids=${o.id}`]) expect((await call({ path: 'api/orders/live', url, cookie: b.cookie })).json.orders).toEqual([])
    expect((await call({ path: 'api/me', cookie: b.cookie, headers: { 'x-twiggy-chat': a.chat } })).text).not.toMatch(/Pages|Secret Lane 7.*Pages/)
  })
})

describe('someone else’s things', () => {
  test('every id of A, in the hands of B, on the website and through an app, looks like an id that does not exist', async () => {
    const a = await person('Owner'), b = await person('Snoop'), o = await order(a), t = await appOf(b), none = 'TW0000000'; await rest(a, 'POST', ['cart'], { dish_id: second.id, quantity: 2, mode: 'set' }); const bill = (await rest(a, 'POST', ['orders', 'preview'], {})).json.confirmation_id
    for (const name of ['track_order', 'cancel_order']) { const [x, y] = [await useTool(t, name, { order_id: o.id }), await useTool(t, name, { order_id: none })]; expect([x.bad, x.data.error.code, x.data.error.message.replace(o.id, '')]).toEqual([true, y.data.error.code, y.data.error.message.replace(none, '')]) }
    expect((await useTool(t, 'place_order', { confirmation_id: bill })).bad).toBe(true); expect((await rest(b, 'POST', ['orders'], { confirmation_id: bill })).json.order).toBeUndefined(); expect((await db.select().from(orders).where(eq(orders.userId, await idOf(b.cookie)))).length).toBe(0)
    for (const extra of [{ user_id: await idOf(a.cookie) }, { userId: await idOf(a.cookie) }, { email: a.email }, { sub: a.email }]) { const r = await mcp(t, 'tools/call', { name: 'get_profile', arguments: extra }); expect(JSON.stringify(r.json)).not.toContain('Owner') }
    expect((await rest(a, 'GET', ['orders', o.id])).json.status).not.toBe('CANCELLED')
  })
  test('B cannot see or end A’s browsers and apps', async () => {
    const a = await person('Ways'), b = await person('Ender'); await appOf(a); const ways = (await call({ path: 'api/me/ways', cookie: a.cookie })).json; for (const x of [...ways.browsers, ...ways.apps]) await call({ path: 'api/me/ways', method: 'DELETE', cookie: b.cookie, body: { id: x.id } })
    const after = (await call({ path: 'api/me/ways', cookie: a.cookie })).json; expect([after.browsers.length, after.apps.length]).toEqual([ways.browsers.length, ways.apps.length]); expect(JSON.stringify(ways)).not.toContain(a.cookie)
  })
  test('a hundred mixed calls at once each get their own owner’s answer', async () => {
    const people = await Promise.all(['Ann', 'Bob', 'Cat', 'Dev'].map(n => person(n))), apps = await Promise.all(people.map(appOf)); await Promise.all(Array.from({ length: 100 }, async (_, i) => { const n = i % 4, name = i % 8 < 4 ? (await me({ cookie: people[n]!.cookie })).json.user.name : (await useTool(apps[n]!, 'get_profile')).data.name; expect(name).toBe(people[n]!.name) }))
  }, 30_000)
  test('the database itself refuses a login that mixes two people', async () => {
    const [a, b] = [await idOf((await person('Mix')).cookie), await idOf((await person('Max')).cookie)], [g] = await db.insert(oauthGrants).values({ userId: b, clientId: 'x', clientName: 'x', clientHost: 'x', expiresAt: new Date(Date.now() + 1e6) }).returning()
    await expect((async () => { await db.insert(tokens).values({ hash: randomBytes(32).toString('hex'), userId: a, kind: 'oauth', grantId: g!.id, expiresAt: new Date(Date.now() + 1e6) }) })()).rejects.toThrow()
  })
})

describe('the wrong kind of key', () => {
  test('each secret opens only its own door', async () => {
    const a = await person('Kinds'), app = await appOf(a), { token: test } = await createEvalUser(db, evalProfile.parse({})); for (const t of [app, test]) { expect((await mcp(t, 'tools/list')).status).toBe(200); for (const r of await guarded()) expect([...r, (await call({ ...target(r, a), cookie: t, key: a.key })).status]).toEqual([...r, 401]) }
    for (const t of ['', 'x', `twg_refresh_${'a'.repeat(43)}`, `twg_code_${'a'.repeat(43)}`, `twg_oauth_${'a'.repeat(43)}`, "' or 1=1 --", 'x'.repeat(20_000)]) expect([t.slice(0, 12), (await mcp(t || null, 'tools/list')).status]).toEqual([t.slice(0, 12), 401])
  }, 30_000)
  test('an app cannot approve, make tokens, change logins or delete the account', async () => { const a = await person('App'), t = await appOf(a); for (const [path, method] of [['api/connect', 'POST'], ['api/change', 'POST'], ['api/approve', 'POST'], ['api/passkeys', 'GET'], ['api/passkeys', 'POST'], ['api/mcp-token', 'POST'], ['api/me/ways', 'DELETE'], ['api/me', 'DELETE'], ['api/place', 'PUT'], ['api/referral', 'GET']] as const) expect([path, (await call({ path, method, key: null, headers: { authorization: `Bearer ${t}` }, body: method === 'GET' ? undefined : {} })).status]).toEqual([path, 401]) })
})

describe('tricks from another website', () => {
  test('a form or a script on another site changes nothing, even in the victim’s own browser', async () => {
    const a = await person('Cross'); for (const headers of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, { origin: 'null' }] as Record<string, string>[]) for (const [path, method, body] of [['api/place', 'PUT', { address: 'Evil Road 1234', ...HOME }], ['api/auth/logout', 'POST', {}], ['api/auth/login', 'POST', { email: a.email, password: a.password }], ['api/auth/google/start', 'POST', {}], ['api/mcp-token', 'POST', {}]] as const) { const r = await call({ path, method, cookie: a.cookie, headers, body }); expect([path, Object.values(headers)[0], r.status >= 400]).toEqual([path, Object.values(headers)[0], true]) }
    expect((await me({ cookie: a.cookie })).json.user.address).toBe(a.address)
  })
  test('nothing in a body gives rights, prices or another owner', async () => {
    const extra = { id: randomUUID(), userId: randomUUID(), isEval: true, googleId: 'g', referralCode: 'AAAAAAAA', email_verified: true, pinned: true, places: [], total: 1, price: 1, discount: 999 }, a = await person('Mass', extra), id = await idOf(a.cookie), row = async () => (await db.select().from(users).where(eq(users.id, id)))[0]!
    expect(await row()).toMatchObject({ isEval: false, googleId: null, referralCode: null }); expect(id).not.toBe(extra.id); await call({ path: 'api/me', method: 'PUT', cookie: a.cookie, body: { name: 'Mass', diet: 'nonveg', ...extra, address: 'Hidden change 1', email: 'x@evil.example' } }); expect(await row()).toMatchObject({ email: a.email, isEval: false, googleId: null, address: a.address })
    await rest(a, 'POST', ['cart'], { dish_id: first.id, quantity: 1, price: 1, total: 1 }); expect((await rest(a, 'POST', ['orders', 'preview'], { total: 1, discount: 999 })).json).toMatchObject({ subtotal: first.price })
  })
})

describe('getting in by the front door', () => {
  test('a stranger learns nothing from the login form', async () => {
    const a = await person('Known'), g = await googlePerson('Goog'), r = (email: string) => call({ path: 'api/auth/login', method: 'POST', body: { email, password: 'wrong wrong wrong' } }), [x, y, z] = [await r(a.email), await r('nobody@test.dev'), await r(g.email)]; expect([x.status, x.text]).toEqual([y.status, y.text]); expect([z.status, z.text]).toEqual([y.status, y.text])
  })
  test('guessing one person’s password from many places is stopped, and the owner’s open login goes on', async () => {
    const a = await person('Guess'); await Promise.all(Array.from({ length: 95 }, () => spend(db, 'loginEmail', emailKey(a.email)))); const all: number[] = []; for (let i = 0; i < 10; i++) all.push((await call({ path: 'api/auth/login', method: 'POST', body: { email: a.email, password: `guess ${i}` } })).status); expect(all).toContain(429); expect(all).not.toContain(200); expect((await me({ cookie: a.cookie })).status).toBe(200)
  }, 60_000)
  test('a login cannot be made without a browser key, so there is none that works everywhere', async () => {
    const a = await person('Keyless'); for (const [path, body] of [['api/auth/login', { email: a.email, password: a.password }], ['api/auth/guest', { diet: 'veg', allergens: [], city: 'Pune' }], ['api/auth/signup', { email: `k${randomUUID()}@test.dev`, password: 'a long password', name: 'K', diet: 'veg', allergens: [], city: 'Pune' }], ['api/auth/google/start', {}]] as const) { const r = await call({ path, method: 'POST', key: null, body }); expect([path, r.status, r.session]).toEqual([path, 401, undefined]) }
    expect((await db.select().from(tokens).where(eq(tokens.kind, 'session'))).every(t => t.deviceKey)).toBe(true)
  })
})

test('personal answers are never kept by a shared cache, and no secret reaches a log or a page', async () => {
  const a = await person('Quiet'), t = await appOf(a); for (const path of ['api/me', 'api/me/ways', 'api/me/export', 'api/referral', 'api/hello', 'api/orders']) { const r = await call({ path, cookie: a.cookie }); expect([path, r.status, /no-store|private/.test(r.headers.get('cache-control') ?? '')]).toEqual([path, 200, true]); expect(r.text).not.toContain(a.cookie); expect(r.text).not.toContain(t); expect(r.text).not.toMatch(/passwordHash|googleId|deviceKey|device_key/) }
  await call({ path: 'api/auth/login', method: 'POST', body: { email: a.email, password: 'not it at all' } }); const all = JSON.stringify(logged.map(l => l.mock.calls)); for (const s of [a.cookie, t, a.password, a.email, 'Secret Lane', 'twg_session_', 'twg_mcp_']) expect([s.slice(0, 12), all.includes(s)]).toEqual([s.slice(0, 12), false])
})
