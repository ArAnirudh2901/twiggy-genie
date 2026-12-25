import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { MockLanguageModelV4 } from 'ai/test'
import { runTurn } from '@/server/agent/turn'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import type { Db } from '@/server/db/client'
import { approvals, orders, passkeyChallenges, passkeys, users } from '@/server/db/schema'
import { changePasskeys, checkSigned, LOST_MS, passkeyPage, passkeysOf, type Ceremony } from '@/server/passkeys'
import { sweep } from '@/server/sweep'
import { Device, proofFor, type Twist } from './authenticator'
import { call, first, person, rest, useTool, type Person } from './browser'
import { openTestDb } from './db'

/** Whoever attacks here has a login or an app's key, but not the finger that unlocks the passkey. */
let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
spyOn(console, 'warn').mockImplementation(() => {})
const idOf = async (p: Person) => (await authenticate(db, p.cookie))!.user.id
const appOf = async (p: Person) => (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string
const asked = async (p: Person) => (await call({ path: 'api/me', cookie: p.cookie })).json.approval as { id: string; passkey: Ceremony; app: string; own: boolean }
const allow = (p: Person, id: string, proof: object) => call({ path: 'api/approve', method: 'POST', cookie: p.cookie, body: { id, allow: true, ...proof } })
const page = async (p: Person) => (await call({ path: 'api/passkeys', cookie: p.cookie })).json as { ask: Ceremony; always: boolean; passkeys: { id: string; label: string; remove_at: string | null }[] }
const change = (p: Person, body: object) => call({ path: 'api/passkeys', method: 'POST', cookie: p.cookie, body })
const placed = async (p: Person) => (await db.select().from(orders).where(eq(orders.userId, await idOf(p)))).length
/** An app fills the cart and asks for the order. Returns what the person then sees. */
async function wants(p: Person, t: string) { await useTool(t, 'add_to_cart', { dish_id: first.id, quantity: 1, mode: 'set' }); await useTool(t, 'place_order', { confirmation_id: (await useTool(t, 'preview_order')).data.confirmation_id }); return asked(p) }
async function owner(name: string, d = new Device()) { const p = await person(name); expect((await change(p, { do: 'add', made: d.make((await page(p)).ask) })).status).toBe(200); return { p, d, t: await appOf(p) } }

describe('an order from an app', () => {
  test('makes a passkey the first time, needs it every time after, and never goes without', async () => {
    const p = await person('First'), t = await appOf(p), d = new Device(), q = await wants(p, t); expect(q.passkey.keys).toEqual([]); expect(q.passkey.rp).toBe('localhost')
    const bare = await allow(p, q.id, {}); expect([bare.status, bare.json.error.code]).toEqual([403, 'PASSKEY']); expect(await placed(p)).toBe(0); expect((await asked(p)).id).toBe(q.id)
    expect((await allow(p, q.id, { made: d.make(q.passkey) })).status).toBe(200); expect(await placed(p)).toBe(1)
    const r = await wants(p, t); expect(r.passkey.keys).toEqual([d.id]); expect((await allow(p, r.id, {})).status).toBe(403); expect((await allow(p, r.id, { signed: d.sign(r.passkey) })).status).toBe(200); expect(await placed(p)).toBe(2)
  })
  test('refuses every forged answer, and an honest one still works afterwards', async () => {
    const { p, d, t } = await owner('Forged'), q = await wants(p, t), other = new Device(), stranger = await owner('Stranger'), good = d.sign(q.passkey)
    const twists: Record<string, Twist> = { 'copy of the site': { origin: 'https://twiggy-genie.example' }, 'look-alike port': { origin: 'http://localhost:3001' }, 'other purpose': { type: 'webauthn.create' }, 'other question': { challenge: Buffer.from('x'.repeat(32)).toString('base64url') }, 'other site': { rp: 'evil.example' }, 'inside a frame': { crossOrigin: true }, 'nobody there': { flags: 0x04 }, 'not unlocked': { flags: 0x01 }, 'other key': { key: other.keys.privateKey }, 'unknown passkey': { id: other.id } }
    for (const [name, twist] of Object.entries(twists)) expect([name, (await allow(p, q.id, { signed: d.sign(q.passkey, twist) })).status]).toEqual([name, 403])
    for (const [name, signed] of Object.entries({ 'someone else’s passkey': stranger.d.sign(q.passkey), 'changed data': { ...good, data: d.sign(q.passkey, { flags: 0x1d }).data }, 'empty signature': { ...good, signature: 'AA' }, 'empty data': { ...good, data: 'AA' }, 'not JSON': { ...good, client: 'bm90IGpzb24' }, 'JSON null': { ...good, client: Buffer.from('null').toString('base64url') } })) expect([name, (await allow(p, q.id, { signed })).status]).toEqual([name, 403])
    for (const signed of [{}, { ...good, id: "' or 1=1 --" }, { ...good, client: 'A'.repeat(9000) }]) expect((await allow(p, q.id, { signed })).status).toBe(400)
    expect(await placed(p)).toBe(0); expect((await allow(p, q.id, { signed: good })).status).toBe(200)
    // The same answer is worth nothing for the next bill, and the old question is over.
    const next = await wants(p, t); for (const id of [q.id, next.id]) expect((await allow(p, id, { signed: good })).status).toBeGreaterThanOrEqual(403); expect(await placed(p)).toBe(1)
  }, 20_000)
  test('a passkey that counts must count upwards, because a copy would not', async () => {
    const { p, d, t } = await owner('Copied', new Device('ec', true)), q = await wants(p, t); expect((await allow(p, q.id, { signed: d.sign(q.passkey) })).status).toBe(200)
    const r = await wants(p, t); for (const counter of [0, 1, d.uses]) expect([counter, (await allow(p, r.id, { signed: d.sign(r.passkey, { counter }) })).status]).toEqual([counter, 403]); expect((await allow(p, r.id, { signed: d.sign(r.passkey) })).status).toBe(200)
  })
  test('nobody can bring a new passkey once there is one', async () => {
    const { p, t } = await owner('Taken'), q = await wants(p, t), mine = new Device(); expect((await allow(p, q.id, { made: mine.make(q.passkey) })).json.error.code).toBe('CONFLICT'); expect((await change(p, { do: 'add', made: mine.make((await page(p)).ask) })).json.error.code).toBe('CONFLICT'); expect(await placed(p)).toBe(0); expect((await page(p)).passkeys.length).toBe(1)
  })
  test('of five first passkeys at the same moment one counts', async () => {
    const p = await person('Race'), asks = await Promise.all(Array.from({ length: 5 }, () => page(p))), all = await Promise.all(asks.map(a => change(p, { do: 'add', made: new Device().make(a.ask) }))); expect(all.filter(r => r.status === 200).length).toBe(1); expect((await page(p)).passkeys.length).toBe(1)
  })
  test('a cancellation needs the press but no passkey, because the time is short', async () => {
    const { p, d, t } = await owner('Undo'), q = await wants(p, t), id = (await allow(p, q.id, { signed: d.sign(q.passkey) })).json.order.order_id; await useTool(t, 'cancel_order', { order_id: id }); const c = await asked(p); expect(c.passkey).toBeNull(); expect((await allow(p, c.id, {})).json.order.status).toBe('CANCELLED')
  })
})

describe('the passkeys of an account', () => {
  test('a new one is checked like an answer, and only kinds we can verify are taken', async () => {
    const p = await person('Made'); for (const kind of ['p384', 'weak', 'ed'] as const) expect([kind, (await change(p, { do: 'add', made: new Device(kind).make((await page(p)).ask) })).status]).toEqual([kind, 403])
    const d = new Device(); for (const twist of [{ origin: 'https://evil.example' }, { type: 'webauthn.get' }, { rp: 'evil.example' }, { flags: 0x41 }, { flags: 0x05 }, { id: new Device().id }] as Twist[]) expect([twist, (await change(p, { do: 'add', made: d.make((await page(p)).ask, twist) })).status]).toEqual([twist, 403])
    expect((await change(p, { do: 'add', made: { ...d.make((await page(p)).ask), key: 'AAAA' } })).status).toBe(403); expect((await page(p)).passkeys).toEqual([]); expect((await change(p, { do: 'add', made: new Device('rsa').make((await page(p)).ask) })).status).toBe(200)
  })
  test('a challenge works once, for ten minutes, for one person', async () => {
    const { p, d } = await owner('Once'), b = await person('Else'), { ask } = await page(p), by = d.sign(ask); expect((await change(b, { do: 'always', on: true, by })).status).toBe(403)
    expect((await change(p, { do: 'always', on: true, by })).status).toBe(200); expect((await change(p, { do: 'always', on: false, by })).status).toBe(403); expect((await page(p)).always).toBe(true)
    const id = await idOf(p), then = new Date(Date.now() - 11 * 60_000), old = await passkeyPage(db, id, then); await expect(changePasskeys(db, id, { do: 'always', on: false, by: d.sign(old.ask) }, 'x')).rejects.toMatchObject({ code: 'PASSKEY' }); await expect(changePasskeys(db, id, { do: 'always', on: false, by: d.sign({ rp: 'localhost', challenge: 'bWFkZSB1cA' }) }, 'x')).rejects.toMatchObject({ code: 'PASSKEY' })
  })
  test('a second one needs the first, and ten are the most', async () => {
    const { p, d } = await owner('Two'), id = await idOf(p); for (let i = 0; i < 9; i++) { const { ask } = await passkeyPage(db, id); await changePasskeys(db, id, { do: 'add', made: new Device().make(ask), by: d.sign(ask) }, `Phone ${i}`) }
    const { ask, passkeys: all } = await passkeyPage(db, id); expect(all.length).toBe(10); await expect(changePasskeys(db, id, { do: 'add', made: new Device().make(ask), by: d.sign(ask) }, 'x')).rejects.toMatchObject({ code: 'QUANTITY_LIMIT' })
    // The new passkey has to answer the same challenge as the old one, so an answer cannot be paired with a passkey from elsewhere.
    const a = await passkeyPage(db, id), b = await passkeyPage(db, id); await changePasskeys(db, id, { do: 'remove', id: all[9]!.id, by: d.sign(a.ask) }, 'x'); const c = await passkeyPage(db, id); await expect(changePasskeys(db, id, { do: 'add', made: new Device().make(b.ask), by: d.sign(c.ask) }, 'x')).rejects.toMatchObject({ code: 'PASSKEY' })
  })
  test('one passkey cannot be saved on two accounts', async () => { const { d } = await owner('Mine'), b = await person('Thief'); expect((await change(b, { do: 'add', made: d.make((await page(b)).ask) })).json.error.code).toBe('CONFLICT') })
  test('removing without it takes a day, asking again does not shorten that, and the owner can stop it', async () => {
    const { p, d, t } = await owner('Lost'), id = await idOf(p), now = Date.now(), at = (h: number) => new Date(now + h * 3_600_000); await changePasskeys(db, id, { do: 'remove', id: d.id }, 'x', at(0)); await changePasskeys(db, id, { do: 'remove', id: d.id }, 'x', at(20))
    const [k] = await passkeysOf(db, id, at(20)); expect(k!.removeAt!.getTime()).toBe(now + LOST_MS); expect((await page(p)).passkeys[0]!.remove_at).toBe(new Date(now + LOST_MS).toISOString())
    // While it runs, a thief still cannot set up a passkey of their own.
    expect((await change(p, { do: 'add', made: new Device().make((await page(p)).ask) })).json.error.code).toBe('CONFLICT')
    expect((await change(p, { do: 'keep', id: d.id })).status).toBe(200); expect((await page(p)).passkeys[0]!.remove_at).toBeNull()
    await changePasskeys(db, id, { do: 'remove', id: d.id }, 'x', at(0)); const q = await wants(p, t); expect((await allow(p, q.id, { signed: d.sign(q.passkey) })).status).toBe(200); expect((await page(p)).passkeys[0]!.remove_at).toBeNull()
  })
  test('after that day the old one is dead and a new one can be made', async () => {
    const { p, d, t } = await owner('Gone'), id = await idOf(p); await changePasskeys(db, id, { do: 'remove', id: d.id }, 'x', new Date(Date.now() - LOST_MS - 1000)); expect((await page(p)).passkeys).toEqual([]); const q = await wants(p, t); expect(q.passkey.keys).toEqual([]); expect((await allow(p, q.id, { signed: d.sign(q.passkey) })).status).toBe(403)
    expect((await change(p, { do: 'keep', id: d.id })).status).toBe(404); expect((await allow(p, q.id, { made: new Device().make(q.passkey) })).status).toBe(200); expect((await db.select().from(passkeys).where(eq(passkeys.userId, id))).length).toBe(1)
  })
  test('with it, removal is at once, and nobody can touch the passkeys of someone else', async () => {
    const { p, d } = await owner('Now'), b = await owner('Nosy'); for (const body of [{ do: 'remove', id: d.id }, { do: 'keep', id: d.id }, { do: 'remove', id: d.id, by: b.d.sign((await page(b.p)).ask) }]) expect((await change(b.p, body)).status).toBe(404)
    expect((await page(p)).passkeys.length).toBe(1); expect((await change(p, { do: 'remove', id: d.id, by: d.sign((await page(p)).ask) })).status).toBe(200); expect((await page(p)).passkeys).toEqual([])
  })
  test('they are in the download without the key itself, and go away with the account and the sweep', async () => {
    const { p, d } = await owner('Data'), id = await idOf(p), r = await call({ path: 'api/me/export', cookie: p.cookie }); expect(r.json.passkeys).toEqual([{ made_in: expect.any(String), added: expect.any(String), last_used: null }]); expect(r.text).not.toContain(d.id); expect(r.json.passkey_for_every_order).toBe(false)
    await db.update(passkeyChallenges).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passkeyChallenges.userId, id)); await db.update(passkeys).set({ removeAt: new Date(Date.now() - 1000) }).where(eq(passkeys.userId, id)); await sweep(db); expect([(await db.select().from(passkeys).where(eq(passkeys.userId, id))).length, (await db.select().from(passkeyChallenges).where(eq(passkeyChallenges.userId, id))).length]).toEqual([0, 0])
    const q = await owner('Leaves'), qid = await idOf(q.p); await db.delete(users).where(eq(users.id, qid)); expect((await db.select().from(passkeys).where(eq(passkeys.userId, qid))).length).toBe(0)
  })
  test('checking one is fast enough to do on every order', async () => { const { p, d } = await owner('Fast'), id = await idOf(p), c = { challenge: 'YQ', rp: 'localhost' }, t0 = performance.now(); for (let i = 0; i < 20; i++) await checkSigned(db, id, d.sign(c), 'YQ'); expect((performance.now() - t0) / 20).toBeLessThan(50) })
})

describe('the passkey on every order', () => {
  const say = async (p: Person, input: any) => { const session = (await authenticate(db, p.cookie, ['session'], undefined, p.chat))!, ev: any[] = []; for await (const e of runTurn({ db, token: p.cookie, session, conversationId: p.chat, models: [{ id: 'm', model: new MockLanguageModelV4({}) }] as any }, input)) ev.push(e); return { ev, text: ev.filter(e => e.type === 'text').map(e => e.delta).join('') } }
  const bill = async (p: Person) => { await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1, mode: 'set' }); return say(p, { text: 'place the order' }) }
  test('is off at first, needs a passkey to turn on, and that passkey to turn off', async () => {
    const p = await person('Switch'); expect((await change(p, { do: 'always', on: true })).status).toBe(403); const { p: q, d } = await owner('Switched'); expect((await page(q)).always).toBe(false); expect((await change(q, { do: 'always', on: true })).json.always).toBe(true); expect((await change(q, { do: 'always', on: false })).status).toBe(403); expect((await change(q, { do: 'always', on: false, by: d.sign((await page(q)).ask) })).json.always).toBe(false)
  })
  test('stops a hijacked browser: a yes in the chat only opens the question', async () => {
    const { p, d } = await owner('Hijack'); await change(p, { do: 'always', on: true }); expect((await bill(p)).ev.some(e => e.type === 'preview')).toBe(true); const r = await say(p, { text: 'yes' }); expect(r.ev.some(e => e.type === 'approve')).toBe(true); expect(r.ev.some(e => e.type === 'order')).toBe(false); expect(r.text).toContain('passkey'); expect(await placed(p)).toBe(0)
    const q = await asked(p); expect([q.own, q.app]).toEqual([true, 'Twiggy Genie']); expect((await allow(p, q.id, {})).status).toBe(403); expect((await allow(p, q.id, proofFor(q.passkey, d))).status).toBe(200); expect(await placed(p)).toBe(1); expect((await say(p, { text: 'yes' })).text).not.toContain('passkey'); expect(await placed(p)).toBe(1)
  })
  test('REST with the same login is stopped too, and "not now" can be followed by a yes', async () => {
    const { p, d } = await owner('Later'); await change(p, { do: 'always', on: true }); await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1 }); const { confirmation_id } = (await rest(p, 'POST', ['orders', 'preview'], {})).json, go = () => rest(p, 'POST', ['orders'], { confirmation_id }); for (let i = 0; i < 4; i++) { expect((await go()).json.status).toBe('waiting_for_user'); expect((await call({ path: 'api/approve', method: 'POST', cookie: p.cookie, body: { id: (await asked(p)).id, allow: false, disconnect: true } })).status).toBe(200) }
    expect((await call({ path: 'api/me', cookie: p.cookie })).status).toBe(200); expect((await go()).json.status).toBe('waiting_for_user'); const q = await asked(p); expect((await allow(p, q.id, proofFor(q.passkey, d))).status).toBe(200)
  })
  test('what apps ask does not use up the person’s own turns', async () => {
    const { p, d, t } = await owner('Turns'); await change(p, { do: 'always', on: true }); const id = await idOf(p), q0 = await wants(p, t), orderId = (await allow(p, q0.id, proofFor(q0.passkey, d))).json.order.order_id as string; await db.insert(approvals).values(Array.from({ length: 25 }, () => ({ userId: id, way: 'x', app: 'Spam (evil.example)', action: 'cancel' as const, orderId, decidedAt: new Date(), expiresAt: new Date() }))); await bill(p); expect((await say(p, { text: 'yes' })).ev.some(e => e.type === 'approve')).toBe(true); const q = await asked(p); expect(q.own).toBe(true); expect((await allow(p, q.id, proofFor(q.passkey, d))).status).toBe(200)
  })
  test('off, the chat orders with a plain yes as before, and a test token never needs a passkey', async () => {
    const { p } = await owner('Plain'); await bill(p); expect((await say(p, { text: 'yes' })).ev.some(e => e.type === 'order')).toBe(true); const { token, userId } = await createEvalUser(db, evalProfile.parse({ city: 'Bengaluru', diet: 'nonveg' })) as any; await db.update(users).set({ passkeyAlways: true }).where(eq(users.id, userId ?? (await authenticate(db, token))!.user.id)); await useTool(token, 'add_to_cart', { dish_id: first.id, quantity: 1 }); expect((await useTool(token, 'place_order', { confirmation_id: (await useTool(token, 'preview_order')).data.confirmation_id })).data.status).toBe('placed')
  })
})
