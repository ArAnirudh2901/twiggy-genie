import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, asc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { safeName } from '@/domain/sanitize'
import { SITE } from '@/site'
import { hashToken, newToken } from './auth'
import { isDocument, readDocument } from './client-document'
import { atomic, type Db } from './db/client'
import { oauthCodes, oauthGrants, oauthRefresh, oauthRequests, tokens } from './db/schema'
import { AppError } from './errors'
import { log } from './log'

/** Signing in to /mcp from Claude, Cursor and other apps: OAuth 2.1 with PKCE, as the MCP specification asks. Every address here comes from SITE and never from a request header. */
export const RESOURCE = `${SITE}/mcp`, SCOPE = 'mcp', RESOURCE_META = `${SITE}/.well-known/oauth-protected-resource/mcp`
const MINUTE = 60_000, DAY = 86_400_000
export const REQUEST_MS = 20 * MINUTE, CODE_MS = 5 * MINUTE, REFRESH_MS = 30 * DAY, GRANT_MS = 90 * DAY, ACCESS_S = 3600
const GRACE_MS = 30_000, MOST_CHILDREN = 3, MOST_GRANTS = 20
const secret = (kind: 'refresh' | 'code') => `twg_${kind}_${randomBytes(32).toString('base64url')}`

export const resourceMeta = { resource: RESOURCE, authorization_servers: [SITE], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'Twiggy food ordering' }
export const serverMeta = {
  issuer: SITE, authorization_endpoint: `${SITE}/oauth/authorize`, token_endpoint: `${SITE}/oauth/token`, registration_endpoint: `${SITE}/oauth/register`, revocation_endpoint: `${SITE}/oauth/revoke`,
  response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'], token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
  // Every connection gets a refresh token. ChatGPT expects one only where offline_access is listed.
  client_id_metadata_document_supported: true, code_challenge_methods_supported: ['S256'], scopes_supported: [SCOPE, 'offline_access'], authorization_response_iss_parameter_supported: true,
}
/** An answer in OAuth's own words, which every client understands. */
export class OAuthError extends Error { constructor(readonly code: 'invalid_request' | 'invalid_grant' | 'invalid_client' | 'unsupported_grant_type' | 'invalid_target' | 'invalid_redirect_uri' | 'invalid_client_metadata' | 'unsupported_response_type' | 'access_denied', message: string) { super(message) } }

// ---------- apps
const LOOP = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(\/[^#\\\s]*)?$/
/** Desktop apps may come back through a link type of their own, such as cursor:// or com.example.app:/. */
const OWN_LINK = /^([a-z][a-z0-9+.-]{2,40}):\/{1,3}[^\s\\#]+$/i
/** These belong to browsers or to the system. Some of them run code, and none is an app that signs in here. */
const NOT_AN_APP = /^(https?|wss?|s?ftps?|file|javascript|vbscript|livescript|data|blob|filesystem|about|view-source|feed|jar|res|resource|mhtml|mk|chrome.*|moz-.*|safari.*|edge|brave|opera|devtools|intent|android-app|content|mailto|tel|sms|facetime.*|smb|afp|nfs|cifs|(web)?davs?|ldaps?|ssh|telnet|vnc|rdp|jnlps?|shell|search|search-ms|ms-.*|itms.*|macappstores?|shortcuts|workflow|applescript|help|x-.*|com\.apple\..*)$/i
const ownLink = (uri: string) => { const kind = OWN_LINK.exec(uri)?.[1]; return !!kind && !NOT_AN_APP.test(kind) }
export function mayReturnTo(uri: string): boolean {
  if (uri.length > 300 || /[\s\\#\u0000-\u001f]/.test(uri) || !URL.canParse(uri)) return false
  const u = new URL(uri)
  return !u.username && !u.password && (u.protocol === 'https:' || LOOP.test(uri) || ownLink(uri))
}
/** Exact match, except that a program on the person's own computer may use another port each time (RFC 8252). */
export function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true
  const a = LOOP.exec(registered), b = LOOP.exec(asked)
  return !!a && !!b && a[1] === b[1] && (a[2] ?? '/') === (b[2] ?? '/')
}
export interface Client { id: string; name: string; redirects: string[] }
const stored = z.object({ n: z.string().min(1).max(60), r: z.array(z.string()).min(1).max(10) })
const registration = z.object({ client_name: z.string().max(500).nullish(), redirect_uris: z.array(z.string().max(2000)).min(1).max(20) })
/**
 * Anyone may register an app, so a registration proves nothing about who it is and there is nothing to keep secret or to store.
 * The id itself carries the name and the return addresses, and both are checked again each time it is used.
 */
export function register(body: unknown, now = Date.now()) {
  const p = registration.safeParse(body)
  if (!p.success) throw new OAuthError('invalid_client_metadata', 'Send redirect_uris as a list of addresses.')
  const r = [...new Set(p.data.redirect_uris.filter(mayReturnTo))].slice(0, 10), n = safeName(p.data.client_name ?? '', 'Unnamed app')
  if (!r.length) throw new OAuthError('invalid_redirect_uri', 'A redirect address must use https, or http on localhost.')
  const client_id = `dcr.${Buffer.from(JSON.stringify({ n, r })).toString('base64url')}`
  return { client_id, client_id_issued_at: Math.floor(now / 1000), client_name: n, redirect_uris: r, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: SCOPE }
}
export function readClient(id: string | null | undefined): Client | null {
  if (!id?.startsWith('dcr.') || id.length > 5000) return null
  try {
    const { n, r } = stored.parse(JSON.parse(Buffer.from(id.slice(4), 'base64url').toString()))
    return r.every(mayReturnTo) ? { id, name: safeName(n, 'Unnamed app'), redirects: r } : null
  } catch { return null }
}
const published = z.object({ client_id: z.string(), client_name: z.string().max(500).nullish(), redirect_uris: z.array(z.string().max(2000)).min(1).max(50) })
/** The app behind an id: one that registered here, or one that publishes who it is at that web address. */
async function findClient(id: string | undefined): Promise<Client | null> {
  if (!id || !isDocument(id)) return readClient(id)
  const p = published.safeParse(await readDocument(id)), redirects = p.success && p.data.client_id === id ? p.data.redirect_uris.filter(mayReturnTo) : []
  return redirects.length ? { id, name: safeName(p.data!.client_name ?? '', 'Unnamed app'), redirects } : null
}
/** Good enough where the id is then compared with the one the login was made for. */
export const couldBeClient = (id: string) => isDocument(id) || !!readClient(id)
/** Where the person is about to be sent, in words. A program on their own computer has no address that says who made it. */
export const hostOf = (uri: string) => (LOOP.test(uri) ? 'this computer' : uri.startsWith('https:') ? new URL(uri).host : `the ${uri.split(':')[0]!.replace(/^./, c => c.toUpperCase())} app`)

// ---------- asking
const answerTo = (uri: string, values: Record<string, string | null | undefined>) => { const u = new URL(uri); for (const [k, v] of Object.entries({ ...values, iss: SITE })) if (v) u.searchParams.set(k, v); return u.href }
export const sameResource = (asked: string) => { if (!URL.canParse(asked)) return false; const u = new URL(asked); return !u.hash && !u.search && u.href.replace(/\/$/, '') === RESOURCE }
/** Checks what an app asks for. A doubt about the app or its address ends on our own page, because sending the person on would help an attacker. Anything else goes back to the app, unless that would start a program on their computer without a click. */
export async function askToConnect(db: Db, q: URLSearchParams, now = new Date()): Promise<string> {
  const one = (name: string) => { const all = q.getAll(name); if (all.length > 1) throw new OAuthError('invalid_request', `${name} was sent twice.`); return all[0] }
  let client: Client | null, asked: string | undefined
  try { client = await findClient(one('client_id')); asked = one('redirect_uri') ?? (client?.redirects.length === 1 ? client.redirects[0] : undefined) } catch { return '/connect?problem=app' }
  if (!client) return '/connect?problem=app'
  if (!asked || !mayReturnTo(asked) || !client.redirects.some(r => sameRedirect(r, asked))) return '/connect?problem=address'
  let state: string | undefined
  try {
    state = one('state')
    if (state && state.length > 4000) { state = undefined; throw new OAuthError('invalid_request', 'state is too long.') }
    if (one('response_type') !== 'code') throw new OAuthError('unsupported_response_type', 'Only response_type=code works here.')
    const challenge = one('code_challenge')
    if (one('code_challenge_method') !== 'S256' || !challenge || !/^[\w-]{43}$/.test(challenge)) throw new OAuthError('invalid_request', 'PKCE with S256 is required.')
    const resource = one('resource')
    if (resource && !sameResource(resource)) throw new OAuthError('invalid_target', `The only resource here is ${RESOURCE}.`)
    const id = randomBytes(32).toString('base64url')
    await db.insert(oauthRequests).values({ idHash: hashToken(id), clientId: client.id, clientName: client.name, clientHost: hostOf(asked), redirectUri: asked, state: state ?? null, codeChallenge: challenge, expiresAt: new Date(now.getTime() + REQUEST_MS) })
    return `/connect?request=${id}`
  } catch (e) { if (!(e instanceof OAuthError)) throw e; if (ownLink(asked)) return '/connect?problem=request'; return answerTo(asked, { error: e.code, error_description: e.message, state }) }
}
const waiting = (id: string, now: Date) => and(eq(oauthRequests.idHash, hashToken(id)), isNull(oauthRequests.decidedAt), gt(oauthRequests.expiresAt, now))
const tooLate = () => new AppError('NOT_FOUND', 'This request has ended. Go back to your app and connect again.')
/** What the page may show about a request. The names were cleaned when they came in. */
export async function readRequest(db: Db, id: string, now = new Date()) {
  const [r] = await db.select({ name: oauthRequests.clientName, host: oauthRequests.clientHost }).from(oauthRequests).where(waiting(id, now))
  if (!r) throw tooLate()
  return r
}
/** The person's answer. It counts once. A yes makes the connection and a code that works for five minutes, because in some apps the person has to copy it by hand. Returns where the browser goes next. */
export async function decide(db: Db, userId: string, id: string, allow: boolean, now = new Date()): Promise<string> {
  const code = secret('code')
  const r = await atomic(db, async tx => {
    const [r] = await tx.update(oauthRequests).set({ decidedAt: now }).where(waiting(id, now)).returning()
    if (!r || !allow) return r
    const old = await tx.select({ id: oauthGrants.id }).from(oauthGrants).where(eq(oauthGrants.userId, userId)).orderBy(asc(sql`coalesce(${oauthGrants.lastUsedAt}, ${oauthGrants.createdAt})`))
    if (old.length >= MOST_GRANTS) await tx.delete(oauthGrants).where(inArray(oauthGrants.id, old.slice(0, old.length - MOST_GRANTS + 1).map(g => g.id)))
    const [g] = await tx.insert(oauthGrants).values({ userId, clientId: r.clientId, clientName: r.clientName, clientHost: r.clientHost, createdAt: now, expiresAt: new Date(now.getTime() + GRANT_MS) }).returning({ id: oauthGrants.id })
    await tx.insert(oauthCodes).values({ hash: hashToken(code), grantId: g!.id, clientId: r.clientId, redirectUri: r.redirectUri, codeChallenge: r.codeChallenge, expiresAt: new Date(now.getTime() + CODE_MS) })
    return r
  })
  if (!r) throw tooLate()
  return answerTo(r.redirectUri, allow ? { code, state: r.state } : { error: 'access_denied', state: r.state })
}

// ---------- tokens
export interface Pair { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }
type Grant = Pick<typeof oauthGrants.$inferSelect, 'id' | 'userId' | 'expiresAt'>
const same = (a: string, b: string) => { const [x, y] = [a, b].map(s => createHash('sha256').update(s).digest()); return timingSafeEqual(x!, y!) }
const dead = () => new OAuthError('invalid_grant', 'This login has ended. Connect again.')
async function issue(tx: Db, g: Grant, parentHash: string | null, now: Date): Promise<Pair> {
  const refresh = secret('refresh'), refreshHash = hashToken(refresh), { token, row } = newToken(g.userId, 'oauth', now), before = (ms: number) => new Date(Math.min(now.getTime() + ms, g.expiresAt.getTime()))
  await tx.insert(oauthRefresh).values({ hash: refreshHash, grantId: g.id, parentHash, createdAt: now, expiresAt: before(REFRESH_MS) })
  await tx.insert(tokens).values({ ...row, expiresAt: before(ACCESS_S * 1000), grantId: g.id, refreshHash })
  return { access_token: token, token_type: 'Bearer', expires_in: Math.floor((before(ACCESS_S * 1000).getTime() - now.getTime()) / 1000), refresh_token: refresh, scope: SCOPE }
}
const drop = async (tx: Db, g: Grant, why: string): Promise<null> => { log('warn', 'app connection ended', { why, grant: g.id }); await tx.delete(oauthGrants).where(eq(oauthGrants.id, g.id)); return null }
/** Locks the connection, so two requests with the same secret are answered one after the other. */
const lock = async (tx: Db, id: string, now: Date): Promise<Grant | undefined> => (await tx.select({ id: oauthGrants.id, userId: oauthGrants.userId, expiresAt: oauthGrants.expiresAt }).from(oauthGrants).where(and(eq(oauthGrants.id, id), gt(oauthGrants.expiresAt, now))).for('update'))[0]

/** `null` from the work means refused. It is turned into an error only after the transaction, so what the refusal deleted stays deleted. */
const settled = async (db: Db, work: (tx: Db) => Promise<Pair | null>): Promise<Pair> => { const pair = await atomic(db, tx => work(tx)); if (!pair) throw dead(); return pair }
export async function swapCode(db: Db, p: { code: string; clientId: string; verifier: string; redirectUri?: string }, now = new Date()): Promise<Pair> {
  return settled(db, async tx => {
    const hash = hashToken(p.code), [c] = await tx.select().from(oauthCodes).where(eq(oauthCodes.hash, hash))
    // Someone who only stole the code does not have the verifier, and learns nothing and breaks nothing by trying.
    if (!c || c.clientId !== p.clientId || (p.redirectUri !== undefined && p.redirectUri !== c.redirectUri) || !same(createHash('sha256').update(p.verifier).digest('base64url'), c.codeChallenge)) return null
    const g = await lock(tx, c.grantId, now)
    if (!g) return null
    const [mine] = await tx.update(oauthCodes).set({ usedAt: now }).where(and(eq(oauthCodes.hash, hash), isNull(oauthCodes.usedAt), gt(oauthCodes.expiresAt, now))).returning({ hash: oauthCodes.hash })
    if (mine) return issue(tx, g, null, now)
    return c.usedAt ? drop(tx, g, 'code used twice') : null
  })
}
/**
 * A refresh token works once and is replaced each time. If an old one comes back after its replacement was used, two parties hold the login, so it ends for both.
 * An app whose answer got lost on the way may try again, as long as nobody used the lost pair.
 */
export async function swapRefresh(db: Db, p: { token: string; clientId: string }, now = new Date()): Promise<Pair> {
  return settled(db, async tx => {
    const hash = hashToken(p.token), find = () => tx.select({ r: oauthRefresh, clientId: oauthGrants.clientId }).from(oauthRefresh).innerJoin(oauthGrants, eq(oauthGrants.id, oauthRefresh.grantId)).where(eq(oauthRefresh.hash, hash))
    const [first] = await find()
    if (!first || first.clientId !== p.clientId || first.r.expiresAt <= now) return null
    const g = await lock(tx, first.r.grantId, now)
    if (!g) return null
    const { r } = (await find())[0]!
    if (r.discardedAt) return drop(tx, g, 'replaced login used')
    if (!r.rotatedAt) { await tx.update(oauthRefresh).set({ rotatedAt: now }).where(eq(oauthRefresh.hash, hash)); return issue(tx, g, hash, now) }
    const children = await tx.select({ hash: oauthRefresh.hash, rotatedAt: oauthRefresh.rotatedAt }).from(oauthRefresh).where(and(eq(oauthRefresh.parentHash, hash), isNull(oauthRefresh.discardedAt))), names = children.map(c => c.hash)
    if (now.getTime() - r.rotatedAt.getTime() <= GRACE_MS) return children.length < MOST_CHILDREN ? issue(tx, g, hash, now) : null
    const [used] = names.length ? await tx.select({ hash: tokens.hash }).from(tokens).where(and(inArray(tokens.refreshHash, names), isNotNull(tokens.lastUsedAt))).limit(1) : []
    if (used || children.some(c => c.rotatedAt)) return drop(tx, g, 'old login used again')
    if (names.length) { await tx.update(oauthRefresh).set({ discardedAt: now }).where(inArray(oauthRefresh.hash, names)); await tx.delete(tokens).where(inArray(tokens.refreshHash, names)) }
    return issue(tx, g, hash, now)
  })
}
/** Ends a connection when the app itself logs out. It says nothing about whether the token was real. */
export async function revoke(db: Db, token: string, clientId: string): Promise<void> {
  const hash = hashToken(token)
  await db.delete(oauthGrants).where(and(eq(oauthGrants.clientId, clientId), sql`${oauthGrants.id} in (select ${tokens.grantId} from ${tokens} where ${tokens.hash} = ${hash} union all select ${oauthRefresh.grantId} from ${oauthRefresh} where ${oauthRefresh.hash} = ${hash})`))
}
