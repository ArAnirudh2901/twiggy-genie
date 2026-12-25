import { afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { menuOf } from '@/domain/catalog'
import type { GenieEvent } from '@/domain/events'
import { ideas, themeSearch } from '@/server/agent/quick'
import { runTurn } from '@/server/agent/turn'
import { admit, authenticate, createEvalUser, createGuest, evalProfile, issueToken, signUp, signUpInput } from '@/server/auth'
import { claimTurn, openChat } from '@/server/chats'
import { addToCart, placeOrder, previewOrder } from '@/server/commerce'
import { atomic, checkedTls, isTransient, steady, together, type Db } from '@/server/db/client'
import { confirmations, orders, rateLimits, tokens, traces, users } from '@/server/db/schema'
import { AppError } from '@/server/errors'
import { LIMITS, network, spend, within } from '@/server/limits'
import { log } from '@/server/log'
import { handleMcp } from '@/server/mcp/handler'
import { explain, readBody, serve } from '@/server/pipeline'
import { sweep } from '@/server/sweep'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
const code = async (p: Promise<unknown>) => { try { await p; return 'OK' } catch (e) { if (e instanceof AppError) return e.code; throw e } }
const wait = async (p: Promise<unknown>) => { try { await p } catch (e) { return (e as AppError).details.retry_after_seconds as number } throw new Error('was not refused') }
const profile = (p = {}) => evalProfile.parse({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...p })
let n = 0
const someone = () => `who-${process.pid}-${++n}`
const quiet = [spyOn(console, 'warn').mockImplementation(() => {}), spyOn(console, 'error').mockImplementation(() => {})] as const
afterEach(() => quiet.forEach(q => q.mockClear()))
const files = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [] })

describe('rate limits', () => {
  const [MAX, SECONDS] = LIMITS.voice[0], start = 1_800_000_000_000
  test('lets exactly the limit through when everyone asks at once', async () => {
    const who = someone(), r = await Promise.all(Array.from({ length: 40 }, () => code(spend(db, 'voice', who, start)))); expect(r.filter(x => x === 'OK')).toHaveLength(MAX)
  })
  test('no double burst where two windows meet, and waiting the stated time always works', async () => {
    const who = someone(), late = start + (SECONDS - 1) * 1000
    for (let i = 0; i < MAX; i++) await spend(db, 'voice', who, late)
    const next = late + 2000, seconds = await wait(spend(db, 'voice', who, next)); expect(seconds).toBeGreaterThan(0); expect(seconds).toBeLessThanOrEqual(SECONDS)
    expect(await code(spend(db, 'voice', who, next + seconds * 1000 - 1500))).toBe('RATE_LIMITED'); expect(await code(spend(db, 'voice', who, next + seconds * 1000))).toBe('OK')
  })
  test('the wait is right for any pattern of earlier use', async () => {
    for (let round = 0; round < 25; round++) {
      const who = someone(); let at = start + Math.floor(Math.random() * SECONDS) * 1000, refused = 0
      for (let i = 0; i < 60 && !refused; i++) { at += Math.floor(Math.random() * 4000); try { await spend(db, 'voice', who, at) } catch (e) { refused = (e as AppError).details.retry_after_seconds as number } }
      expect(refused).toBeGreaterThan(0); expect(await code(spend(db, 'voice', who, at + refused * 1000))).toBe('OK')
    }
  }, 30_000)
  test('people do not share a limit, refusals cost no database work, and the count left is told', async () => {
    const who = someone(), other = someone(); expect((await spend(db, 'voice', who, start)).remaining).toBe(MAX - 1)
    for (let i = 1; i < MAX; i++) await spend(db, 'voice', who, start)
    expect(await code(spend(db, 'voice', who, start))).toBe('RATE_LIMITED'); expect(await code(spend(db, 'voice', other, start))).toBe('OK')
    const insert = spyOn(db, 'insert'); expect(await code(spend(db, 'voice', who, start + 1000))).toBe('RATE_LIMITED'); expect(insert).not.toHaveBeenCalled(); insert.mockRestore()
    expect(await within(db, 'voice', who, start)).toBe(false)
  })
  test('networks: one home is one network, and no address is stored', () => {
    const at = (ip?: string) => network(new Request('http://t', ip ? { headers: { 'x-forwarded-for': ip } } : {}))
    expect(at('2001:db8:1:2::1')).toBe(at('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')); expect(at('2001:db8:1:2::1')).not.toBe(at('2001:db8:1:3::1')); expect(at('::ffff:1.2.3.4')).toBe(at('1.2.3.4')); expect(at('1.2.3.4, 9.9.9.9')).toBe(at('1.2.3.4')); expect(at('1.2.3.4')).not.toBe(at('1.2.3.5'))
    for (const junk of ['', ':::::', '::', 'x', '1.2.3', `${'a:'.repeat(5000)}`]) expect(at(junk || undefined)).toHaveLength(22)
    expect(at('1.2.3.4')).not.toContain('1.2.3')
  })
  test('/mcp tells a client that is too fast when to come back, and leaves others alone', async () => {
    const a = await createEvalUser(db, profile()), b = await createEvalUser(db, profile()), [max, seconds] = LIMITS.mcp[0]
    await db.insert(rateLimits).values([0, 1].map(d => ({ key: `mcp/${seconds}:${a.userId}`, window: Math.floor(Date.now() / 1000 / seconds) + d, count: max, expiresAt: new Date(Date.now() + 1e6) })))
    const ask = (token: string) => handleMcp(new Request('http://t/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }))
    const no = await ask(a.token), yes = await ask(b.token); expect(no.status).toBe(429); expect(Number(no.headers.get('retry-after'))).toBeGreaterThan(0); expect((await no.json()).error.data.code).toBe('RATE_LIMITED')
    expect([yes.status, yes.headers.get('ratelimit-limit'), yes.headers.get('ratelimit-remaining')]).toEqual([200, String(max), String(max - 1)]); expect(yes.headers.get('x-request-id')).toBeTruthy()
  })
})

test('the database certificate is always checked', () => {
  expect(checkedTls('postgres://u:p@h/db?sslmode=require&channel_binding=require')).toBe('postgres://u:p@h/db?sslmode=verify-full&channel_binding=require')
  expect(checkedTls('postgres://u:p@localhost/db')).toBe('postgres://u:p@localhost/db')
})

describe('many queries in one trip', () => {
  const row = (key: string) => ({ key, window: 1, count: 1, expiresAt: new Date(Date.now() + 1e6) }), saved = async (key: string) => (await db.select().from(rateLimits).where(eq(rateLimits.key, key))).length
  test('a transaction saves everything or nothing, wherever it fails, and its connection stays usable', async () => {
    // More rounds than the pool has connections, so a connection left in a bad state would show.
    for (let i = 0; i < 12; i++) {
      const a = someone(), b = someone(), c = someone(), d = someone()
      await expect(atomic(db, (tx, last) => last(tx.insert(rateLimits).values(row(a)), tx.insert(rateLimits).values(row(a)), tx.insert(rateLimits).values(row(b))))).rejects.toThrow()
      expect([await saved(a), await saved(b)]).toEqual([0, 0])
      expect(await code(atomic(db, async tx => { await tx.insert(rateLimits).values(row(c)); throw new AppError('CONFLICT', 'no') }))).toBe('CONFLICT'); expect(await saved(c)).toBe(0)
      expect(await atomic(db, async (tx, last) => { const [x] = await tx.insert(rateLimits).values(row(c)).returning(), [[y]] = await last(tx.insert(rateLimits).values(row(d)).returning()); return [x!.key, y!.key] })).toEqual([c, d]); expect([await saved(c), await saved(d)]).toEqual([1, 1])
    }
  })
  test('answers come back to the query that asked, and one bad query does not spoil later ones', async () => {
    const keys = Array.from({ length: 30 }, someone); await db.insert(rateLimits).values(keys.map(row))
    const read = (k: string) => together(db, one => Promise.all([one.select({ key: rateLimits.key }).from(rateLimits).where(eq(rateLimits.key, k)), one.select({ key: rateLimits.key }).from(rateLimits).where(eq(rateLimits.key, k + '?'))]))
    expect((await Promise.all(keys.map(read))).map(([[x], none]) => [x!.key, none.length])).toEqual(keys.map(k => [k, 0]))
    await Promise.all(keys.slice(0, 8).map(k => expect(together(db, one => Promise.all([one.insert(rateLimits).values(row(k)), one.select().from(rateLimits).where(eq(rateLimits.key, k))]))).rejects.toThrow())); expect((await read(keys[0]!))[0]).toHaveLength(1)
  })
  test('sign-in counts only real callers, lets exactly the limit in, and then refuses without the database', async () => {
    const { token, userId } = await createEvalUser(db, profile()), [max] = LIMITS.voice[0], at = new Date(Math.ceil(Date.now() / 60_000) * 60_000), used = async () => (await db.select().from(rateLimits)).filter(r => r.key.endsWith(userId)).length
    for (const t of [null, 'x', token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')]) expect(await admit(db, t, 'voice', undefined, null, at)).toBeNull()
    expect(await admit(db, token, 'voice', ['session'], null, at)).toBeNull(); expect(await admit(db, token, 'voice', undefined, null, new Date(at.getTime() + 3 * 86_400_000))).toBeNull(); expect(await used()).toBe(0)
    const got = await Promise.all(Array.from({ length: 40 }, () => code(admit(db, token, 'voice', undefined, null, at)))); expect(got.filter(g => g === 'OK')).toHaveLength(max); expect(new Set(got)).toEqual(new Set(['OK', 'RATE_LIMITED']))
    const select = spyOn(db, 'select'), insert = spyOn(db, 'insert'); expect(await code(admit(db, token, 'voice', undefined, null, at))).toBe('RATE_LIMITED'); expect(select).not.toHaveBeenCalled(); expect(insert).not.toHaveBeenCalled(); select.mockRestore(); insert.mockRestore()
    expect((await admit(db, token, 'chat', undefined, null, at))!.session.user.id).toBe(userId)
  })
  test('an email can be used once, and a refused sign-up leaves nothing behind', async () => {
    const email = `${someone()}@example.com`, p = signUpInput.parse({ ...profile(), name: 'A', address: '1 Long Street', email, password: 'long enough' }), all = await Promise.all(Array.from({ length: 6 }, () => code(signUp(db, p))))
    expect(all.filter(x => x === 'OK')).toHaveLength(1); expect(all.filter(x => x === 'EMAIL_TAKEN')).toHaveLength(5); expect(await db.select().from(users).where(eq(users.email, email))).toHaveLength(1)
  })
})

describe('structure', () => {
  test('every API route goes through the shared pipeline', () => {
    const routes = files('src/app').filter(f => f.endsWith('route.ts')); expect(routes.length).toBeGreaterThan(15)
    for (const f of routes) { const s = readFileSync(f, 'utf8'); for (const [, name, how] of s.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = (\w+)/g)) if (how !== 'handle') expect(`${f} ${name} ${how}`).toMatch(/ (?:open|signedIn|serve|forApps|document)$/); expect(`${f} ${/export (?:async )?function (?:GET|POST|PUT|PATCH|DELETE)/.test(s)}`).toEndWith('false') }
  })
  test('layers only look down: food rules know nothing of the server, and the browser gets no server code', () => {
    const real = (f: string) => [...readFileSync(f, 'utf8').matchAll(/^import (?!type )(.*?) from '([^']+)'/gm)].filter(m => !/^\{\s*(?:type \w+,?\s*)+\}$/.test(m[1]!)).map(m => m[2]!)
    for (const f of files('src/domain')) for (const i of real(f)) expect(`${f} ${i}`).not.toMatch(/ (?:@\/(?:server|ui|app)|\.\.\/(?:server|ui|app)|drizzle|next|react|pg|ai)/)
    for (const f of files('src/ui')) for (const i of real(f)) expect(`${f} ${i}`).not.toMatch(/ @\/server/)
    for (const f of files('src/server')) for (const i of real(f)) expect(`${f} ${i}`).not.toMatch(/ @\/(?:ui|app)/)
    for (const f of files('src/server/agent')) expect(readFileSync(f, 'utf8')).not.toMatch(/import \{[^}]*\bplaceOrder\b[^}]*\} from/)
  })
})

describe('requests and failures', () => {
  const stream = (chunks: number, size = 1000) => { let sent = 0; return { sent: () => sent, body: new ReadableStream<Uint8Array>({ pull(c) { if (sent++ >= chunks) c.close(); else c.enqueue(new Uint8Array(size)) } }) } }
  test('a body is cut off as soon as it is too big, whatever length it claims', async () => {
    const s = stream(10_000), r = new Request('http://t', { method: 'POST', body: s.body, duplex: 'half' } as RequestInit); expect(await code(readBody(r, 20_000))).toBe('TOO_LARGE'); expect(s.sent()).toBeLessThan(60)
    expect((await readBody(new Request('http://t', { method: 'POST', body: stream(20).body, duplex: 'half' } as RequestInit), 20_000)).byteLength).toBe(20_000); expect((await readBody(new Request('http://t'), 10)).byteLength).toBe(0)
  })
  test('answers never show inside details, and carry an id that is in the log', async () => {
    const secret = 'Flat 9, Secret Street', bad = Object.assign(new Error(`Failed query: insert params: ${secret}`), { cause: Object.assign(new Error('relation does not exist'), { code: '42P01' }) })
    const res = await serve(async () => { throw bad })(new Request('http://t/api/chats/0b0f7c1e-aaaa-4bbb-8ccc-1234567890ab')), text = await res.text(), logged = quiet[1].mock.calls.flat().join('\n')
    expect(res.status).toBe(500); expect(text).not.toContain('relation'); expect(logged).not.toContain('Secret'); expect(logged).toContain('42P01'); expect(logged).toContain(res.headers.get('x-request-id')!); expect(logged).toContain('/api/chats/:id'); expect(logged).not.toContain('0b0f7c1e')
  })
  test('a database that is away gives 503 with a wait, not a crash', () => { for (const e of [{ code: 'ECONNREFUSED' }, { code: '57014' }, { message: 'timeout exceeded when trying to connect' }, { message: 'Query read timeout' }]) { const r = explain(Object.assign(new Error('x'), { cause: Object.assign(new Error(e.message ?? 'x'), e) })); expect([r.status, r.headers['Retry-After']]).toEqual([503, '3']) } })
  test('a tool that cannot reach the database says to try again, not that something broke', async () => {
    const { token } = await createEvalUser(db, profile()), broken = Object.assign(new Error('x'), { cause: Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }) }), update = spyOn(db, 'update').mockImplementation((() => { throw broken }) as never)
    const r = await handleMcp(new Request('http://t/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'add_to_cart', arguments: { dish_id: 'D0001' } } }) })), body = await r.text(); update.mockRestore(); expect(body).toContain('UNAVAILABLE'); expect(body).not.toContain('lock timeout')
  })
  test('only lost work is run again, never a refusal and never a slow query', async () => {
    const run = async (error: unknown, fails: number) => { let tries = 0; const out = await steady(async () => { if (tries++ < fails) throw error; return 'done' }).catch(() => 'failed'); return [tries, out] }, coded = (c: string) => Object.assign(new Error(c), { code: c })
    expect(await run(coded('ECONNRESET'), 2)).toEqual([3, 'done']); expect(await run(coded('40P01'), 9)).toEqual([3, 'failed']); expect(await run(new AppError('OVER_LIMIT', 'no'), 9)).toEqual([1, 'failed']); expect(await run(coded('57014'), 9)).toEqual([1, 'failed']); expect(isTransient(coded('23505'))).toBe(false)
  })
})

describe('one message at a time in a chat', () => {
  test('ten at once: one gets in, others wait, and a dead server does not block the chat for ever', async () => {
    const { userId } = await createEvalUser(db, profile()), id = await openChat(db, userId), got = await Promise.allSettled(Array.from({ length: 10 }, () => claimTurn(db, userId, id))), won = got.filter(g => g.status === 'fulfilled'); expect(won).toHaveLength(1)
    expect(await code(claimTurn(db, userId, id))).toBe('BUSY'); expect(await code(claimTurn(db, userId, id, new Date(Date.now() + 61_000)))).toBe('OK')
    await won[0]!.value.release(); expect(await code(claimTurn(db, userId, id))).toBe('BUSY')
  })
  test('release opens it again, a stranger never gets in, and a changed cart is noticed', async () => {
    const { token, userId } = await createEvalUser(db, profile()), id = await openChat(db, userId), t = await claimTurn(db, userId, id), s = (await authenticate(db, token, undefined, undefined, id))!; expect(t.cartVersion).toBe(s.cart.version); await t.release()
    expect(await code(claimTurn(db, (await createEvalUser(db, profile())).userId, id))).toBe('BUSY'); await addToCart(db, s, { dishId: menuOf('R001')[0]!.id, quantity: 1 }); expect((await claimTurn(db, userId, id)).cartVersion).toBeGreaterThan(s.cart.version)
  })
})

describe('Genie under limits', () => {
  const ask = async (text: string, more = {}) => { const { token, userId } = await createEvalUser(db, profile({ diet: 'veg' })), id = await openChat(db, userId), ev: GenieEvent[] = []; for await (const e of runTurn({ db, token, session: (await authenticate(db, token, undefined, undefined, id))!, conversationId: id, now: () => new Date('2026-12-24T14:30:00Z'), models: [], ...more }, { text })) ev.push(e); return ev }
  test('our own chips are answered without the model, with dishes that keep the rules, and not the same ones each time', async () => {
    const evening = new Date('2026-12-24T14:30:00Z'), home = { diet: 'veg' as const, allergens: [], city: 'Bengaluru' as const, location: { lat: 12.9716, lng: 77.5946 } }, offered = new Set(Array.from({ length: 40 }, () => ideas(home, evening).chips).flat().filter(c => themeSearch(c))); expect(offered.size).toBeGreaterThan(2)
    const seen = new Set<string>()
    for (const chip of [...offered, ...Array(5).fill('Something sweet')]) {
      const ev = await ask(chip), cards = (ev.find(e => e.type === 'options') as any).dishes; expect((ev.at(-1) as any).stats).toMatchObject({ llm_calls: 0, model: 'code' }); expect(cards.length).toBeGreaterThan(1); expect(cards.every((d: any) => d.veg_type === 'veg')).toBe(true); expect(new Set(cards.map((d: any) => d.restaurant_id)).size).toBe(cards.length)
      expect(ev.some(e => e.type === 'text' && /busy/.test(e.delta))).toBe(false); if (chip === 'Something sweet') seen.add(cards.map((d: any) => d.dish_id).join())
    }
    expect(seen.size).toBeGreaterThan(1)
  })
  test('a network that used up its share of the model still gets food by plain search', async () => {
    let asked = 0; const ev = await ask('paneer from anywhere please', { mayAskModel: async () => { asked++; return false }, models: undefined }); expect(asked).toBe(1); expect((ev.at(-1) as any).stats.llm_calls).toBe(0); expect(ev.some(e => e.type === 'options')).toBe(true)
  })
})

test('the nightly clean-up removes what is over and keeps what people still need', async () => {
  const day = 86_400_000, old = (d: number) => new Date(Date.now() - d * day), age = (id: string, d: number) => db.update(users).set({ createdAt: old(d) }).where(eq(users.id, id)), alive = async (id: string) => (await db.select().from(users).where(eq(users.id, id))).length === 1
  const evalOld = await createEvalUser(db, profile()), evalNew = await createEvalUser(db, profile()), guestGone = await createGuest(db, profile()), guestHere = await createGuest(db, profile()), guestFed = await createGuest(db, profile({ address: '4 Fed Street', lat: 12.97, lng: 77.59 })), member = await signUp(db, signUpInput.parse({ email: `keep-${process.pid}@test.dev`, password: 'correct horse', name: 'K', diet: 'veg', allergens: [], city: 'Bengaluru', address: '12 Test Road' }))
  const id = async (token: string) => (await authenticate(db, token))!.user.id, ids = { gone: await id(guestGone.token), here: await id(guestHere.token), fed: await id(guestFed.token), member: await id(member.token) }
  const s = (await authenticate(db, guestFed.token))!; await addToCart(db, s, { dishId: menuOf('R001').find(d => d.price < 300)!.id, quantity: 1 }); const p = await previewOrder(db, (await authenticate(db, guestFed.token))!, new Date()); const placed = await placeOrder(db, s.user, p.confirmationId); expect(placed.status).toBe('placed')
  await Promise.all([age(evalOld.userId, 4), ...Object.values(ids).map(i => age(i, 40))]); for (const i of [ids.gone, ids.fed, ids.member]) await db.update(tokens).set({ expiresAt: old(1) }).where(eq(tokens.userId, i))
  await issueToken(db, ids.member, 'mcp'); await db.insert(rateLimits).values({ key: 'old', window: 1, count: 1, expiresAt: old(1) }); await db.insert(traces).values({ userId: null, promptVersion: 'old', model: 'code', outcome: 'x', llmCalls: 0, toolCalls: [], guards: [], inputTokens: 0, cachedTokens: 0, outputTokens: 0, firstEventMs: 1, latencyMs: 1, createdAt: old(31) })
  await sweep(db)
  expect(await Promise.all([evalOld.userId, evalNew.userId, ids.gone, ids.here, ids.fed, ids.member].map(alive))).toEqual([false, true, false, true, true, true])
  expect(await db.select().from(orders).where(eq(orders.userId, ids.fed))).toHaveLength(1); expect(await db.select().from(confirmations).where(eq(confirmations.userId, ids.fed))).toHaveLength(1); expect(await db.select().from(rateLimits).where(eq(rateLimits.key, 'old'))).toHaveLength(0); expect(await db.select().from(traces).where(eq(traces.promptVersion, 'old'))).toHaveLength(0); expect(await db.select().from(tokens).where(eq(tokens.userId, ids.member))).toHaveLength(1)
}, 30_000)
test('log lines are JSON and keep out query values', () => { log('error', 'x', { a: 1 }, new Error('boom')); expect(JSON.parse(quiet[1].mock.calls[0]![0] as string)).toMatchObject({ event: 'x', a: 1, error: { message: 'boom' } }) })
