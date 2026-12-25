import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { authenticate, createGuest, enterGoogle, evalProfile, issueToken, logIn, signUp, signUpGoogle, signUpInput, type GoogleOutcome } from '@/server/auth'
import { addToCart } from '@/server/commerce'
import type { Db } from '@/server/db/client'
import { users } from '@/server/db/schema'
import { AppError } from '@/server/errors'
import { askGoogle, CALLBACK, googleUser, hasGoogle, HOLD_SECONDS, seal, unseal, type GoogleUser } from '@/server/google'
import { menuOf } from '@/domain/catalog'
import { openTestDb } from './db'

let db: Db, sent: URLSearchParams | null = null
const real = globalThis.fetch, was = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET }, ORIGIN = 'https://food.test'
beforeAll(async () => { db = await openTestDb() })
beforeEach(() => { process.env.GOOGLE_CLIENT_ID = ' client-1 '; process.env.GOOGLE_CLIENT_SECRET = 'secret-1\n' })
afterEach(() => { globalThis.fetch = real; for (const [k, v] of [['GOOGLE_CLIENT_ID', was.id], ['GOOGLE_CLIENT_SECRET', was.secret]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v })
const quiet = [spyOn(console, 'warn').mockImplementation(() => {}), spyOn(console, 'error').mockImplementation(() => {})]
const code = async (p: Promise<unknown>) => { try { await p; return 'OK' } catch (e) { if (e instanceof AppError) return e.code; throw e } }
const answer = (body: unknown, status = 200) => { globalThis.fetch = (async (_: string, init: RequestInit) => { sent = init.body as URLSearchParams; return Response.json(body, { status }) }) as unknown as typeof fetch }
const jwt = (c: object) => ({ id_token: `x.${Buffer.from(JSON.stringify(c)).toString('base64url')}.y` })
const from = { keep: false, key: 'k', request: null }
let n = 0
const person = (p: Partial<GoogleUser> = {}): GoogleUser => { const id = `${process.pid}-${++n}`; return { sub: `sub-${id}`, email: `g${id}@gmail.com`, name: 'Asha', owned: true, ...p } }
const rules = evalProfile.parse({ diet: 'jain', allergens: ['peanut'], city: 'Pune' }), form = (email: string) => signUpInput.parse({ ...rules, name: 'P', address: '1 Long Road', email, password: 'a long password' })
const token = (o: GoogleOutcome) => { if (o.how === 'new') throw new Error('was new'); return o.token }

describe('going to Google', () => {
  test('asks for one code that only this browser can use', () => {
    const url = askGoogle(ORIGIN, { ...from, keep: true }), u = new URL(url), q = u.searchParams, state = q.get('state')!, ticket = unseal('ticket', state)!
    expect([u.origin + u.pathname, q.get('client_id'), q.get('redirect_uri'), q.get('response_type'), q.get('scope'), q.get('code_challenge_method')]).toEqual(['https://accounts.google.com/o/oauth2/v2/auth', 'client-1', ORIGIN + CALLBACK, 'code', 'openid email profile', 'S256'])
    expect(q.get('code_challenge')).toBe(createHash('sha256').update(ticket.verifier).digest('base64url')); expect(ticket).toMatchObject({ ...from, keep: true, nonce: q.get('nonce') }); expect(Buffer.from(state, 'base64url').toString('latin1')).not.toContain(ticket.verifier); expect(url.length).toBeLessThan(2000); expect(url).not.toContain('secret'); expect(askGoogle(ORIGIN, { ...from, keep: true })).not.toContain(state)
  })
  test('what travels cannot be read, changed, swapped or kept for long', () => {
    const t = { ...from, nonce: 'n', verifier: 'v' }, text = seal('ticket', t), g = { ...person(), key: 'k' }, held = seal('pending', g), raw = Buffer.from(held, 'base64url'), at = Date.now()
    expect(unseal('ticket', text)).toEqual(t); expect(unseal('pending', held)).toEqual(g); expect(raw.toString('latin1')).not.toContain(g.email); expect(unseal('pending', held, at + HOLD_SECONDS * 1000 + 50)).toBeNull(); expect(unseal('pending', text)).toBeNull(); expect(unseal('ticket', held)).toBeNull()
    for (let i = 0; i < raw.length; i++) { const b = Buffer.from(raw); b[i]! ^= 1; expect(unseal('pending', b.toString('base64url'))).toBeNull() }
    for (const bad of [undefined, null, '', '.', 'x', 'a'.repeat(40), 'a'.repeat(9999), held.slice(0, -2), raw.subarray(0, 28).toString('base64url')]) expect(unseal('pending', bad)).toBeNull()
    process.env.GOOGLE_CLIENT_SECRET = 'other'; expect(unseal('pending', held)).toBeNull()
  })
  test('is off without both keys', async () => {
    for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']) { const v = process.env[k]; process.env[k] = ' '; expect(hasGoogle()).toBe(false); expect(() => askGoogle(ORIGIN, from)).toThrow(AppError); process.env[k] = v }
    expect(hasGoogle()).toBe(true)
  })
})

describe('coming back from Google', () => {
  const { ticket } = { ticket: { nonce: 'n-1', verifier: 'v-1', ...from } }, soon = () => Math.floor(Date.now() / 1000) + 600
  const good = () => ({ iss: 'https://accounts.google.com', aud: 'client-1', exp: soon(), nonce: 'n-1', sub: '42', email: 'Asha@Gmail.com', email_verified: true, name: ' Asha R ' })
  test('reads the person and sends the secret only to Google', async () => {
    answer(jwt(good())); expect(await googleUser(ORIGIN, 'the-code', ticket)).toEqual({ sub: '42', email: 'asha@gmail.com', name: 'Asha R', owned: true })
    expect(Object.fromEntries(sent!)).toEqual({ code: 'the-code', client_id: 'client-1', client_secret: 'secret-1', redirect_uri: ORIGIN + CALLBACK, grant_type: 'authorization_code', code_verifier: 'v-1' })
    answer(jwt({ ...good(), email: 'a@work.example', hd: 'work.example', name: undefined })); expect(await googleUser(ORIGIN, 'c', ticket)).toMatchObject({ name: 'a', owned: true })
    answer(jwt({ ...good(), email: 'a@yahoo.example' })); expect((await googleUser(ORIGIN, 'c', ticket)).owned).toBe(false); answer(jwt({ ...good(), email: 'a@evil-gmail.com' })); expect((await googleUser(ORIGIN, 'c', ticket)).owned).toBe(false)
  })
  test('refuses every token that is not for this login', async () => {
    for (const bad of [{ iss: 'https://evil.example' }, { aud: 'client-2' }, { exp: soon() - 700 }, { nonce: 'n-2' }, { nonce: undefined }, { email_verified: false }, { email_verified: 'true' }, { email: undefined }, { sub: '' }, { sub: undefined }]) { answer(jwt({ ...good(), ...bad })); expect([bad, await code(googleUser(ORIGIN, 'c', ticket))]).toEqual([bad, 'BAD_LOGIN']) }
    for (const [body, status] of [[{ error: 'invalid_grant' }, 400], [{ error: 'invalid_client' }, 401], [null, 200], [{}, 200], [{ id_token: 'junk' }, 200], [{ id_token: 'a.b.c' }, 200]] as const) { answer(body, status); expect(await code(googleUser(ORIGIN, 'c', ticket))).toBe('BAD_LOGIN') }
    globalThis.fetch = (async () => { throw new TypeError('offline') }) as unknown as typeof fetch; expect(await code(googleUser(ORIGIN, 'c', ticket))).toBe('BAD_LOGIN')
    globalThis.fetch = (async () => new Response('<html>')) as unknown as typeof fetch; expect(await code(googleUser(ORIGIN, 'c', ticket))).toBe('BAD_LOGIN')
    expect(JSON.stringify(quiet.map(q => q.mock.calls))).not.toMatch(/secret-1|asha@|client-1/i)
  })
})

describe('whose account it is', () => {
  const guest = async () => { const g = await createGuest(db, rules), s = (await authenticate(db, g.token))!; return { ...g, s } }
  test('someone new is asked for food rules first, then the same person comes back by id, even with a new email', async () => {
    const g = person(); expect(await enterGoogle(db, g, null, false)).toEqual({ how: 'new' }); expect(await db.select().from(users).where(eq(users.email, g.email))).toHaveLength(0)
    const { userId } = await signUpGoogle(db, g, rules), back = await enterGoogle(db, { ...g, email: `moved-${g.email}` }, null, false), s = (await authenticate(db, token(back)))!
    expect([back.how, s.user.id, s.user.email, s.user.diet, s.user.allergens, s.user.passwordHash]).toEqual(['back', userId, g.email, 'jain', ['peanut'], null])
    expect(await code(logIn(db, { email: g.email, password: '' }))).toBe('BAD_LOGIN'); expect(await code(signUp(db, form(g.email)))).toBe('EMAIL_TAKEN')
  })
  test('a guest keeps the tiffin and rules, and an open bill stays good', async () => {
    const { userId, token: old, s } = await guest(), dish = menuOf('R001').find(d => d.vegType === 'veg')!
    await db.update(users).set({ diet: 'nonveg', allergens: [], city: 'Bengaluru' }).where(eq(users.id, userId)); const now = (await authenticate(db, old))!
    await addToCart(db, now, { dishId: dish.id, quantity: 2 }); const before = (await authenticate(db, old))!; expect(before.cart.items).toHaveLength(1); const g = person(), r = await enterGoogle(db, g, s.user, true), after = (await authenticate(db, token(r)))!
    expect([r.how, after.user.id, after.user.email, after.user.name, after.cart.version, after.cart.items]).toEqual(['kept', userId, g.email, 'Asha', before.cart.version, before.cart.items]); expect(await authenticate(db, old)).toBeNull()
  })
  test('a guest who asked to keep things is not moved to another account without a word', async () => {
    const g = person(); await signUpGoogle(db, g, rules); const { s, token: t } = await guest()
    expect(await code(enterGoogle(db, g, s.user, true))).toBe('EMAIL_TAKEN'); expect((await authenticate(db, t))!.user.email).toBeNull(); expect((await enterGoogle(db, g, s.user, false)).how).toBe('back')
  })
  test('a stranger who signed up with your Gmail first is locked out when you arrive', async () => {
    const g = person(), stranger = await signUp(db, form(g.email)), app = await issueToken(db, stranger.userId, 'mcp'), r = await enterGoogle(db, g, null, false)
    expect(r.how).toBe('linked'); expect((await authenticate(db, token(r)))!.user.id).toBe(stranger.userId); expect(await authenticate(db, stranger.token)).toBeNull(); expect(await authenticate(db, app)).toBeNull(); expect(await code(logIn(db, { email: g.email, password: 'a long password' }))).toBe('BAD_LOGIN')
  })
  test('an address Google does not run never opens a password account, and neither does a second Google account', async () => {
    const g = person({ email: `y${process.pid}@yahoo.example`, owned: false }), own = await signUp(db, form(g.email)); expect(await code(enterGoogle(db, g, null, false))).toBe('EMAIL_TAKEN'); expect(await authenticate(db, own.token)).not.toBeNull(); expect(await code(logIn(db, { email: g.email, password: 'a long password' }))).toBe('OK')
    const a = person(); await signUpGoogle(db, a, rules); expect(await code(enterGoogle(db, { ...person(), email: a.email }, null, false))).toBe('EMAIL_TAKEN')
  })
  test('two tabs at once make one account', async () => {
    const g = person(), all = await Promise.all(Array.from({ length: 6 }, () => code(signUpGoogle(db, g, rules)))); expect(all.filter(x => x === 'OK')).toHaveLength(1); expect(all.filter(x => x === 'EMAIL_TAKEN')).toHaveLength(5)
    const h = person(); await signUp(db, form(h.email)); const joined = await Promise.all(Array.from({ length: 6 }, () => enterGoogle(db, h, null, false).then(r => r.how, e => (e as AppError).code))); expect(joined.filter(x => x === 'linked')).toHaveLength(1); expect(joined.every(x => ['linked', 'back', 'EMAIL_TAKEN'].includes(x))).toBe(true)
  })
})
