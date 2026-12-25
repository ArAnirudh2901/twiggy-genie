import type { GenieEvent, OptionCard } from '@/domain/events'
import type { Diet, Kitchen } from '@/domain/types'
import type { ChatRow } from '@/server/chats'
import type { CartView, OrderView } from '@/server/commerce'
import type { Place } from '@/server/db/schema'
import type { PlanDay } from '@/server/plan'
import type { OpenApproval } from '@/server/approvals'
import type { Waiting } from '@/server/profile'

export interface Me {
  user: { name: string; email: string | null; by_google: boolean; diet: Diet; allergens: string[]; city: string; address: string; lat: number; lng: number; pinned: boolean; recipient: string | null; places: Place[]; budget: number | null; kitchen: Kitchen; loved: string[]; disliked: string[] }
  cart: CartView; orders: OrderView[]; stats: { orders: number; saved: number }; plan: PlanDay[]; change: Waiting | null; approval: OpenApproval | null; today: string; ideas: { part: string; chips: string[] }; chats: ChatRow[]
  chat: { id: string; incognito: boolean; order_id: string | null; history: { role: 'user' | 'assistant'; text: string }[]; waiting: 'order' | 'cancel' | null; ask: 1 | 2; options: OptionCard[] }
}
export type Verdict = 'loved' | 'disliked'
export class ApiError extends Error { constructor(message: string, public status: number, public code = '') { super(message) } }
/** The chat on screen. Every request names it, so the server uses that chat's cart. */
export const scope: { chat: string | null; friend?: string } = { chat: null }
/** The page asks for its data before this code has arrived (see layout.tsx). That answer is used once, for the same chat only. */
function early(path: string, method: string, chat: string | null): Promise<Response> | null {
  const w = window as unknown as { twiggyEarly?: { chat: string | null; res: Promise<Response> } }, e = w.twiggyEarly
  if (path !== '/api/me' || method !== 'GET' || !e) return null
  delete w.twiggyEarly
  return e.chat === chat ? e.res : null
}
/** How far this device's clock is from the server's. A cancellation window of three minutes must not depend on a wrong clock. */
let skew = 0
export const serverNow = () => Date.now() + skew
function compare(res: Response) { const said = Date.parse(res.headers.get('date') ?? ''), off = said + 500 - Date.now(); if (said && Math.abs(off - skew) > 2000) skew = Math.abs(off) > 2000 ? off : 0 }
type Proof = ((method: string, path: string) => Promise<string>) & { clock(now: number): void }
/** Signs a call with this browser's own key, without which the login cookie is worth nothing (see proof.ts). If this device's clock is wrong, the server says so and the call is signed once more. */
export async function signed(path: string, init: RequestInit = {}, first?: Promise<Response> | null): Promise<Response> {
  const proof = (window as unknown as { twiggyProof: Proof }).twiggyProof
  const go = async () => { const mark = await proof(init.method ?? 'GET', path).catch(() => ''); return fetch(path, { ...init, headers: { ...(init.headers as Record<string, string>), ...(mark ? { 'x-twiggy-proof': mark } : {}) } }) }
  const res = await (first ?? go()), now = Number(res.headers.get('x-twiggy-clock'))
  if (!first) compare(res)
  if (!now) return res
  proof.clock(now); return go()
}
/** Leaves for Google's login page. `request` is the app that waits to be connected. */
export async function toGoogle(o: { keep?: boolean; request?: string }) { location.assign((await api<{ url: string }>('/api/auth/google/start', { keep: o.keep ?? false, request: o.request }, 'POST', null)).url) }
let trip: Promise<void> | undefined
/** Back from Google with a one-time code after the #. This browser signs it to finish, and the address then says how it went. */
export function fromGoogle(): Promise<void> {
  return (trip ??= (async () => {
    const { code, state } = Object.fromEntries(new URLSearchParams(location.hash.slice(1))), put = (how: string) => { const u = new URL(location.href); u.hash = ''; u.searchParams.set('google', how); history.replaceState(null, '', u) }
    put('finish')
    put(await api<{ how: string }>('/api/auth/google/finish', { code, state }, 'POST', null).then(r => r.how, e => (e instanceof ApiError && e.status === 429 ? 'busy' : 'failed')))
  })())
}
export const finishing = () => new URLSearchParams(location.search).get('google') === 'finish'
const OFFLINE = 'No connection. Check your internet and try again.'
export async function api<T = { ok: true }>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', chat = scope.chat): Promise<T> {
  let res: Response
  try { res = await signed(path, { method, headers: { ...(chat ? { 'x-twiggy-chat': chat } : {}), ...(scope.friend ? { 'x-twiggy-guest': scope.friend } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }, early(path, method, chat)) } catch { throw new ApiError(OFFLINE, 0) }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error?.message ?? 'Something failed on our side. Try again.', res.status, data?.error?.code)
  return data as T
}
export type StreamEvent = GenieEvent | { type: 'error'; message: string }
export async function sendTurn(chat: string, input: object, on: (e: StreamEvent) => void): Promise<void> {
  let res: Response
  try { res = await signed('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversation_id: chat, input }) }) } catch { throw new ApiError(OFFLINE, 0) }
  if (!res.ok || !res.body) { const error = (await res.json().catch(() => null))?.error; throw new ApiError(error?.message ?? 'Something failed on our side. Try again.', res.status, error?.code) }
  const reader = res.body.getReader(), decoder = new TextDecoder()
  let buffer = '', finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const parts = buffer.split('\n\n'); buffer = parts.pop()!
      for (const p of parts) if (p.startsWith('data: ')) { const e = JSON.parse(p.slice(6)) as StreamEvent; finished ||= e.type === 'done' || e.type === 'error'; on(e) }
    }
  } catch { /* handled below */ }
  if (!finished) throw new ApiError('The connection dropped mid-reply. Reload to see where things stand.', 0)
}
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`
export const ALLERGEN_LABEL: Record<string, string> = { peanut: 'Peanut', tree_nut: 'Tree nuts', dairy: 'Dairy', gluten: 'Gluten', soy: 'Soy', egg: 'Egg', shellfish: 'Shellfish' }
export const DIET_LABEL: Record<string, string> = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'I eat everything' }
export const STAGES = [['PLACED', 'Sent to the kitchen'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Cooking'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']] as const
/** Every status an order has had, in the words of the page. */
export const stepName = (status: string) => (status === 'CANCELLED' ? 'Cancelled' : (STAGES.find(([s]) => s === status)?.[1] ?? status))
export const isLive = (o: OrderView | null | undefined): o is OrderView => !!o && !['DELIVERED', 'CANCELLED'].includes(o.status)
export const dishName = (name: string) => name.replace(/ \((?:Regular|Large|Combo|Special)\)$/, '')
export const dishSize = (name: string) => / \((Regular|Large|Combo|Special)\)$/.exec(name)?.[1] ?? null
