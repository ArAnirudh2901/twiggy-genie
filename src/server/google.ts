import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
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

// What waits between two steps. It is encrypted, so nobody can read or change it, and it lasts as long as an app waits for its answer.
export const HOLD_SECONDS = 1200
/** `key` is the browser that left for Google. The ticket goes along as Google's `state`, so every tab has its own and no cookie can get lost. */
const ticket = z.object({ nonce: z.string(), verifier: z.string(), keep: z.boolean(), key: z.string(), request: z.string().nullable() })
const pending = z.object({ sub: z.string(), email: z.string(), name: z.string(), owned: z.boolean(), key: z.string() })
const KINDS = { ticket, pending }
type Held<K extends keyof typeof KINDS> = z.infer<(typeof KINDS)[K]>
export type Ticket = Held<'ticket'>
const lock = () => createHash('sha256').update(`twiggy-hold:${keys().secret}`).digest()
export function seal<K extends keyof typeof KINDS>(kind: K, value: Held<K>, now = Date.now()): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', lock(), iv).setAAD(Buffer.from(kind))
  const body = Buffer.concat([c.update(JSON.stringify({ value, until: now + HOLD_SECONDS * 1000 })), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')
}
export function unseal<K extends keyof typeof KINDS>(kind: K, text: string | null | undefined, now = Date.now()): Held<K> | null {
  const all = Buffer.from(text ?? '', 'base64url')
  if (all.length < 29 || all.length > 4000) return null
  let open: string
  try { const d = createDecipheriv('aes-256-gcm', lock(), all.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(kind)).setAuthTag(all.subarray(12, 28)); open = d.update(all.subarray(28), undefined, 'utf8') + d.final('utf8') } catch { return null }
  const { value, until } = JSON.parse(open) as { value: unknown; until: number }
  return until > now ? (KINDS[kind].parse(value) as Held<K>) : null
}

/** Where to send the browser. With `keep`, the person asked to keep what they did as a guest. `request` names an app that is waiting to be connected. */
export function askGoogle(origin: string, { keep, key, request }: Pick<Ticket, 'keep' | 'key' | 'request'>): string {
  const t = { nonce: random(), verifier: random(), keep, key, request }
  const q = new URLSearchParams({ client_id: keys().id, redirect_uri: origin + CALLBACK, response_type: 'code', scope: 'openid email profile', state: seal('ticket', t), nonce: t.nonce, code_challenge: createHash('sha256').update(t.verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' })
  return `${AUTH}?${q}`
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
