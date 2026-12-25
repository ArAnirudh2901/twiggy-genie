import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { AppError } from './errors'
import { log } from './log'

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth', TOKEN = 'https://oauth2.googleapis.com/token'
export const CALLBACK = '/api/auth/google/callback'
/** `owned` is true when Google itself runs the mailbox, so nobody else can hold that address. */
export interface GoogleUser { sub: string; email: string; name: string; owned: boolean }

const read = () => ({ id: process.env.GOOGLE_CLIENT_ID?.trim() ?? '', secret: process.env.GOOGLE_CLIENT_SECRET?.trim() ?? '' })
export const hasGoogle = () => { const { id, secret } = read(); return !!id && !!secret }
const keys = () => { if (!hasGoogle()) throw new AppError('NOT_FOUND', 'Google login is not set up here.'); return read() }
const failed = () => new AppError('BAD_LOGIN', 'Google login did not work. Try again.')
const random = () => randomBytes(32).toString('base64url')

// What the browser holds between two steps. It is signed, so it cannot be changed, and it stops working after ten minutes.
export const HOLD_SECONDS = 600
const ticket = z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), keep: z.boolean(), device: z.object({ key: z.string(), label: z.string() }), request: z.string().nullable() })
const pending = z.object({ sub: z.string(), email: z.string(), name: z.string(), owned: z.boolean(), key: z.string() })
const KINDS = { ticket, pending }
type Held<K extends keyof typeof KINDS> = z.infer<(typeof KINDS)[K]>
export type Ticket = Held<'ticket'>
const sign = (text: string) => createHmac('sha256', createHash('sha256').update(`twiggy-hold:${keys().secret}`).digest()).update(text).digest()
export function seal<K extends keyof typeof KINDS>(kind: K, value: Held<K>, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ value, until: now + HOLD_SECONDS * 1000 })).toString('base64url')
  return `${body}.${sign(`${kind}.${body}`).toString('base64url')}`
}
export function unseal<K extends keyof typeof KINDS>(kind: K, text: string | undefined, now = Date.now()): Held<K> | null {
  const [body = '', mark = ''] = (text ?? '').split('.'), given = Buffer.from(mark, 'base64url'), right = sign(`${kind}.${body}`)
  if (given.length !== right.length || !timingSafeEqual(given, right)) return null
  const { value, until } = JSON.parse(Buffer.from(body, 'base64url').toString()) as { value: unknown; until: number }
  return until > now ? (KINDS[kind].parse(value) as Held<K>) : null
}

/** Where to send the browser. With `keep`, the person asked to keep what they did as a guest. `request` names an app that is waiting to be connected. */
export function askGoogle(origin: string, { keep, device, request }: Pick<Ticket, 'keep' | 'device' | 'request'>): { url: string; ticket: Ticket } {
  const t = { state: random(), nonce: random(), verifier: random(), keep, device, request }
  const q = new URLSearchParams({ client_id: keys().id, redirect_uri: origin + CALLBACK, response_type: 'code', scope: 'openid email profile', state: t.state, nonce: t.nonce, code_challenge: createHash('sha256').update(t.verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' })
  return { url: `${AUTH}?${q}`, ticket: t }
}

const claims = z.object({ iss: z.enum(['https://accounts.google.com', 'accounts.google.com']), aud: z.string(), exp: z.number(), nonce: z.string(), sub: z.string().min(1).max(255), email: z.email().max(200).transform(e => e.toLowerCase()), email_verified: z.literal(true), name: z.string().nullish(), hd: z.string().nullish() })
/** Swaps the one-time code for the person. The token comes straight from Google over TLS, so Google's docs ask only for the checks below and not for its signature. */
export async function googleUser(origin: string, code: string, t: Ticket, now = Date.now()): Promise<GoogleUser> {
  const { id, secret } = keys()
  let status = 0, body: { id_token?: string; error?: string } | null
  try {
    const res = await fetch(TOKEN, { method: 'POST', body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: origin + CALLBACK, grant_type: 'authorization_code', code_verifier: t.verifier }), signal: AbortSignal.timeout(8000) })
    status = res.status; body = await res.json()
  } catch (e) { log('warn', 'google did not answer', { status }, e); throw failed() }
  if (!body?.id_token) { log('error', 'google refused the login', { status, why: String(body?.error).slice(0, 60) }); throw failed() }
  let raw: unknown
  try { raw = JSON.parse(Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString()) } catch { raw = null }
  const c = claims.safeParse(raw)
  if (!c.success || c.data.aud !== id || c.data.nonce !== t.nonce || c.data.exp * 1000 <= now) { log('error', 'google login not accepted', { fields: c.success ? 'aud, nonce or exp' : c.error.issues.map(i => i.path.join('.')).join() }); throw failed() }
  const { sub, email, name, hd } = c.data
  return { sub, email, name: (name?.trim() || email.split('@')[0]!).slice(0, 60), owned: !!hd || email.endsWith('@gmail.com') }
}
