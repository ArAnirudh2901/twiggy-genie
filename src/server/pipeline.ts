import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { isTransient } from './db/client'
import { AppError } from './errors'
import type { Quota } from './limits'
import { log, requestId, withRequestId } from './log'

const SLOW_MS = 1500, MAX_BODY = 20_000
/** Never stored. Browsers keep a 410 for good unless told not to, so one closed chat would block every later load. */
export const refuse = (error: object, status: number, headers: Record<string, string> = {}) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
/** Turns any failure into an answer that is safe to show. The details stay in the log, under the same request id. */
export function explain(e: unknown): { status: number; body: { code: string; message: string } & Record<string, unknown>; headers: Record<string, string> } {
  if (e instanceof AppError) return { status: e.status, body: { code: e.code, message: e.message, ...e.details }, headers: { ...(e.details.retry_after_seconds ? { 'Retry-After': String(e.details.retry_after_seconds) } : {}), ...(e.code === 'CLOCK' ? { 'X-Twiggy-Clock': String(e.details.now) } : {}) } }
  if (e instanceof z.ZodError) return { status: 400, body: { code: 'INVALID_INPUT', message: e.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join(' ') }, headers: {} }
  const busy = isTransient(e)
  log('error', busy ? 'database unavailable' : 'unexpected error', {}, e)
  return busy ? { status: 503, body: { code: 'UNAVAILABLE', message: 'Twiggy is very busy right now. Try again in a few seconds.', retry_after_seconds: 3 }, headers: { 'Retry-After': '3' } } : { status: 500, body: { code: 'INTERNAL', message: 'Something failed on our side. Try again.', request_id: requestId() }, headers: {} }
}
export const problem = (e: unknown) => { const { status, body, headers } = explain(e); return refuse(body, status, headers) }
export function withQuota(res: Response, q: Quota): Response {
  res.headers.set('RateLimit-Limit', String(q.limit)); res.headers.set('RateLimit-Remaining', String(q.remaining)); res.headers.set('RateLimit-Reset', String(q.reset))
  return res
}
/** Ids and share tokens are part of some paths and must not reach a log. */
const safePath = (url: string) => new URL(url).pathname.split('/').map(s => (/^(?:twg_|TW[A-Z0-9]{8}$|R\d+$)|^[\w-]{20,}$/.test(s) ? ':id' : s)).join('/')

type Next<P> = (request: Request, context?: { params: Promise<P> }) => Promise<Response>
/** The way in for every request: a request id, one place that turns errors into answers, and a log line when something was slow or broken. */
export function serve<P = object>(work: (request: Request, params: P) => Promise<Response>, onError: (e: unknown) => Response = problem): Next<P> {
  return (request, context) => {
    const id = randomBytes(9).toString('base64url')
    return withRequestId(id, async () => {
      const started = performance.now()
      let res: Response
      try { res = await work(request, (await context?.params) ?? ({} as P)) } catch (e) { res = onError(e) }
      res.headers.set('X-Request-Id', id)
      const ms = Math.round(performance.now() - started)
      if (res.status >= 500 || ms > SLOW_MS) log(res.status >= 500 ? 'error' : 'warn', 'request', { method: request.method, path: safePath(request.url), status: res.status, ms })
      return res
    })
  }
}

/** Reads a body but stops as soon as it is too big, whatever length the caller claimed. */
export async function readBody(r: Request, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooBig = () => new AppError('TOO_LARGE', 'That request is too large.')
  if (Number(r.headers.get('content-length') ?? 0) > most) throw tooBig()
  const parts: Uint8Array[] = [], reader = r.body?.getReader()
  let size = 0
  for (;;) {
    const p = await reader?.read()
    if (!p || p.done) break
    size += p.value.byteLength
    if (size > most) { await reader!.cancel().catch(() => {}); throw tooBig() }
    parts.push(p.value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.byteLength }
  return all
}
export async function readObject(r: Request): Promise<Record<string, unknown>> {
  const text = new TextDecoder().decode(await readBody(r, MAX_BODY))
  try { return text ? JSON.parse(text) : {} } catch { throw new AppError('INVALID_INPUT', 'The body is not valid JSON.') }
}
export const readJson = async <T extends z.ZodType>(r: Request, schema: T): Promise<z.output<T>> => schema.parse(await readObject(r))
/** A login cookie counts only for calls made by our own pages, reads included. Browsers set this header themselves, and a page cannot change it. */
export function assertOwnPage(h: Headers) { const from = h.get('sec-fetch-site'); if (from && from !== 'same-origin' && from !== 'none') throw new AppError('UNAUTHORISED', 'This request came from another site.') }
/** State-changing browser calls must come from our own pages. SameSite cookies are the first guard, this is the second. */
export function assertSameOrigin(r: Request) {
  const origin = r.headers.get('origin')
  if (r.method !== 'GET') assertOwnPage(r.headers)
  if (r.method !== 'GET' && origin && (!URL.canParse(origin) || new URL(origin).host !== (r.headers.get('x-forwarded-host') ?? r.headers.get('host')))) throw new AppError('UNAUTHORISED', 'This request came from another site.')
}
