import { mock } from 'bun:test'
import { AsyncLocalStorage } from 'node:async_hooks'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { menuOf, restaurantsIn } from '@/domain/catalog'
import { CITY_CENTRES } from '@/domain/geo'
import { signedText } from '@/server/device'

export let jar = new Map<string, string>()
export const lifeOf = new Map<string, number | undefined>()
const mine = new AsyncLocalStorage<Map<string, string>>()
mock.module('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => { const jar = mine.getStore()!; return ({
    get: (k: string) => (jar.has(k) ? { name: k, value: jar.get(k)! } : undefined), set: (k: string, v: string, o?: { maxAge?: number }) => { lifeOf.set(v, o?.maxAge); if (o?.maxAge === 0) jar.delete(k); else jar.set(k, v) },
    delete: (k: string | { name: string }) => void jar.delete(typeof k === 'string' ? k : k.name),
  }) },
}))
type Route = Record<string, (r: Request, c: { params: Promise<any> }) => Promise<Response>>
export const load = (path: string) => import(`../src/app/${path}/route.ts`) as Promise<Route>

export interface Key { priv: KeyObject; id: string }
export const newKey = (): Key => { const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), j = publicKey.export({ format: 'jwk' }); return { priv: privateKey, id: `${j.x}.${j.y}` } }
export const prove = (key: Key, method: string, url: string, time = Date.now()) => `${key.id}.${time}.${sign('sha256', Buffer.from(signedText(method, url, time)), { key: key.priv, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
export const keyOf = new Map<string, Key>()

export interface Call { path: string; method?: string; url?: string; params?: object; body?: unknown; form?: Record<string, string>; cookie?: string; cookies?: Record<string, string>; key?: Key | null; headers?: Record<string, string> }
let net = 0
export async function call({ path, method = 'GET', url = `/${path}`, params = {}, body, form, cookie, cookies = {}, key, headers = {} }: Call) {
  const cookieJar = new Map([...(cookie ? [['twiggy_session', cookie] as const] : []), ...Object.entries(cookies)])
  const signer = key === undefined ? ((cookie && keyOf.get(cookie)) || newKey()) : key
  const sent = new Headers({ host: 'localhost:3000', 'x-forwarded-for': `10.9.${(net >> 8) & 255}.${net++ & 255}`, 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/150.0 Safari/537.36', ...(signer ? { 'x-twiggy-proof': prove(signer, method, url) } : {}), ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...headers })
  const request = new Request(`http://localhost:3000${url}`, { method, headers: sent, body: form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body) })
  const route = await load(path), res = await mine.run(cookieJar, () => route[method]!(request, { params: Promise.resolve(params) })), text = await res.text(), now = cookieJar.get('twiggy_session')
  jar = cookieJar
  if (signer && now && now !== cookie) keyOf.set(now, signer)
  return { status: res.status, text, headers: res.headers, session: now, json: (() => { try { return JSON.parse(text) } catch { return null } })() }
}

export const kitchen = restaurantsIn('Bengaluru').find(r => r.isOpen && menuOf(r.id).filter(d => d.price < 300).length > 4)!
export const [first, second] = menuOf(kitchen.id).filter(d => d.price < 300) as [ReturnType<typeof menuOf>[number], ReturnType<typeof menuOf>[number]]
export const HOME = CITY_CENTRES.Bengaluru
let made = 0
export async function person(name: string, more: object = {}, key = newKey()) {
  const email = `${name}-${process.pid}-${++made}@test.dev`.toLowerCase(), password = `${name} long password`, address = `${name} Secret Lane 7`
  const r = await call({ path: 'api/auth/signup', method: 'POST', key, body: { email, password, name, address, ...HOME, diet: 'nonveg', allergens: [], city: 'Bengaluru', ...more } })
  if (r.status !== 201) throw new Error(`sign-up failed: ${r.text}`)
  return { name, email, password, cookie: r.session!, key, chat: r.json.chat.id as string, address }
}
export type Person = Awaited<ReturnType<typeof person>>
export const rest = (p: Person, method: string, path: string[], body?: unknown, headers = {}) => call({ path: 'api/v1/[...path]', url: `/api/v1/${path.join('/')}`, method, params: { path }, body, cookie: p.cookie, headers: { 'x-twiggy-chat': p.chat, ...headers } })
export async function order(p: Person) {
  await rest(p, 'POST', ['cart'], { dish_id: first.id, quantity: 1, mode: 'set' })
  const bill = (await rest(p, 'POST', ['orders', 'preview'], {})).json.confirmation_id as string
  return { bill, id: (await rest(p, 'POST', ['orders'], { confirmation_id: bill })).json.order.order_id as string }
}
export async function visitor(rules: object = {}) {
  const key = newKey(), r = await call({ path: 'api/auth/guest', method: 'POST', key, body: { diet: 'nonveg', allergens: [], city: 'Bengaluru', ...rules } })
  if (r.status !== 201) throw new Error(`no guest: ${r.text}`)
  return { name: 'Guest', email: '', password: '', cookie: r.session!, key, chat: r.json.chat.id as string, address: '' }
}
export async function mcp(token: string | null, method: string, params: object = {}) {
  const r = await call({ path: 'mcp', method: 'POST', key: null, body: { jsonrpc: '2.0', id: 1, method, params }, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) } })
  const data = r.json ?? JSON.parse(r.text.split(/^data: ?/m).at(-1)!)
  return { ...r, json: data }
}
export async function useTool(token: string, name: string, args: object = {}) { const r = await mcp(token, 'tools/call', { name, arguments: args }), c = r.json.result; let body: any = c?.content?.[0]?.text; try { body = JSON.parse(body) } catch {} return { status: r.status, bad: !!c?.isError, data: body } }
