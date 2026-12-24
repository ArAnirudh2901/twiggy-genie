import { createHash } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { Db } from './db/client'
import { rateLimits } from './db/schema'
import { AppError } from './errors'
import { log } from './log'

const MINUTE = 60, HOUR = 3600, DAY = 86_400
/**
 * Every limit in the app, as [most requests, seconds]. The first group counts a person, the second a network.
 * Many homes in India share one mobile address, so the network limits are wide and only guard what needs no login.
 */
export const LIMITS = {
  read: [[240, MINUTE]], write: [[60, MINUTE]], mcp: [[600, MINUTE]], stream: [[40, MINUTE]], chat: [[30, MINUTE], [400, DAY]], voice: [[12, MINUTE], [150, DAY]],
  newChat: [[30, MINUTE], [300, DAY]], shareLink: [[20, HOUR]], mcpToken: [[10, HOUR]], login: [[10, 5 * MINUTE]], loginEmail: [[100, HOUR]],
  visitor: [[240, MINUTE]], account: [[200, HOUR]], evalToken: [[300, MINUTE], [5000, DAY]], loginNetwork: [[60, 5 * MINUTE]], aiNetwork: [[60, MINUTE], [1500, DAY]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>
export type LimitName = keyof typeof LIMITS
export interface Quota { limit: number; remaining: number; reset: number }

const digest = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 22)
export const emailKey = (email: string) => digest(email)
/** Names a network without storing its address. A home owns a whole IPv6 /64, so only that half counts. */
export function network(request: Request): string {
  const ip = (request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'local').trim().toLowerCase(), v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1]
  if (v4 || !ip.includes(':')) return digest(v4 ?? ip)
  const [head = '', tail] = ip.split('::'), a = head.split(':').filter(Boolean), b = (tail ?? '').split(':').filter(Boolean)
  return digest([...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':'))
}

// A refused caller is remembered here until its wait is over, so a flood stops at this server and never reaches the database.
const blocked = new Map<string, number>()
const inWords = (s: number) => (s < 90 ? `${s} ${s === 1 ? 'second' : 'seconds'}` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${Math.ceil(s / 3600)} hours`)
const tooMany = (seconds: number) => new AppError('RATE_LIMITED', `Too many requests. Try again in ${inWords(seconds)}.`, { retry_after_seconds: seconds })
export function assertNotBlocked(name: LimitName, who: string, now = Date.now()) {
  const until = blocked.get(`${name}:${who}`)
  if (until && until > now) throw tooMany(Math.ceil((until - now) / 1000))
}

/**
 * Sliding window in one atomic statement, shared by every server. The previous window counts for the part of it that is still in view,
 * so nobody gets a double burst where two windows meet. A refused request is not counted, so waiting always helps.
 */
async function take(db: Db, name: LimitName, who: string, max: number, seconds: number, now: number): Promise<Quota> {
  const key = `${name}/${seconds}:${who}`, at = now / 1000, window = Math.floor(at / seconds), elapsed = at - window * seconds, inView = 1 - elapsed / seconds
  const before = sql<number>`coalesce((select p.count from rate_limits p where p.key = ${key} and p."window" = ${window - 1}), 0)`
  const [added] = await db.insert(rateLimits).values({ key, window, count: 1, expiresAt: new Date((window + 2) * seconds * 1000) })
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.window], set: { count: sql`${rateLimits.count} + 1` }, setWhere: sql`${rateLimits.count} + 1 + ${before} * ${inView}::float8 <= ${max}` })
    .returning({ count: rateLimits.count, before })
  if (added && added.count + added.before * inView <= max) return { limit: max, remaining: Math.floor(max - added.count - added.before * inView), reset: Math.ceil(seconds - elapsed) }
  const [r] = added ? [added] : await db.select({ count: rateLimits.count, before }).from(rateLimits).where(and(eq(rateLimits.key, key), eq(rateLimits.window, window)))
  const count = r?.count ?? max, room = max - 1 - count
  const wait = Math.max(1, Math.ceil(room >= 0 && r?.before ? seconds * (1 - room / r.before) - elapsed : seconds - elapsed + seconds * (1 - (max - 1) / count)))
  // One line per blocked caller and server, not one per refused request.
  log('warn', 'limit reached', { limit: name, wait })
  if (blocked.size > 10_000) blocked.clear()
  blocked.set(`${name}:${who}`, now + wait * 1000)
  throw tooMany(wait)
}
/** Counts one request against every window of a limit. Throws RATE_LIMITED, with the wait in seconds, when one is full. */
export async function spend(db: Db, name: LimitName, who: string, now = Date.now()): Promise<Quota> {
  assertNotBlocked(name, who, now)
  const all = await Promise.all(LIMITS[name].map(([max, seconds]) => take(db, name, who, max, seconds, now)))
  return all.reduce((a, b) => (b.remaining < a.remaining ? b : a))
}
/** For limits that make the service simpler instead of refusing. */
export const within = (db: Db, name: LimitName, who: string, now = Date.now()) => spend(db, name, who, now).then(() => true, e => { if (e instanceof AppError) return false; throw e })
