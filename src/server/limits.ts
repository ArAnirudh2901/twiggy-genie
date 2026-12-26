import { createHash } from 'node:crypto'
import { and, eq, sql, type SQLWrapper } from 'drizzle-orm'
import { together, type Db } from './db/client'
import { rateLimits } from './db/schema'
import { AppError } from './errors'
import { log } from './log'

const MINUTE = 60, HOUR = 3600, DAY = 86_400
export const LIMITS = {
  read: [[240, MINUTE]], write: [[60, MINUTE]], mcp: [[600, MINUTE]], chat: [[30, MINUTE], [400, DAY]], voice: [[12, MINUTE], [150, DAY]], speak: [[12, MINUTE], [150, DAY]],
  newChat: [[30, MINUTE], [300, DAY]], shareLink: [[20, HOUR]], mcpToken: [[10, HOUR]], login: [[10, 5 * MINUTE]], loginEmail: [[100, HOUR]], download: [[10, HOUR]], change: [[30, HOUR]], referral: [[20, HOUR]], aiGuest: [[15, MINUTE], [150, DAY]],
  visitor: [[240, MINUTE]], account: [[200, HOUR]], evalToken: [[300, MINUTE], [5000, DAY]], loginNetwork: [[60, 5 * MINUTE]], oauth: [[3000, MINUTE]], area: [[120, MINUTE]], aiNetwork: [[60, MINUTE], [1500, DAY]],
  areaAll: [[240, MINUTE]], aiGuests: [[60, MINUTE], [1500, DAY]], aiAll: [[120, MINUTE], [3000, DAY]],
} as const satisfies Record<string, readonly (readonly [number, number])[]>
export type LimitName = keyof typeof LIMITS
export interface Quota { limit: number; remaining: number; reset: number }

const digest = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 22)
export const emailKey = (email: string) => digest(email)
export function network(request: Request): string {
  const ip = (request.headers.get('x-forwarded-for')?.split(',')[0] ?? 'local').trim().toLowerCase(), v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1]
  if (v4 || !ip.includes(':')) return digest(v4 ?? ip)
  const [head = '', tail] = ip.split('::'), a = head.split(':').filter(Boolean), b = (tail ?? '').split(':').filter(Boolean)
  return digest([...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b].slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':'))
}

const blocked = new Map<string, number>()
const inWords = (s: number) => (s < 90 ? `${s} ${s === 1 ? 'second' : 'seconds'}` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${Math.ceil(s / 3600)} hours`)
const tooMany = (seconds: number) => new AppError('RATE_LIMITED', `Too many requests. Try again in ${inWords(seconds)}.`, { retry_after_seconds: seconds })
export function assertNotBlocked(name: LimitName, who: string, now = Date.now()) {
  const until = blocked.get(`${name}:${who}`)
  if (until && until > now) throw tooMany(Math.ceil((until - now) / 1000))
}

interface Slot { name: LimitName; max: number; seconds: number; window: number; elapsed: number; inView: number }
const slotsOf = (name: LimitName, now: number): Slot[] => LIMITS[name].map(([max, seconds]) => { const at = now / 1000, window = Math.floor(at / seconds), elapsed = at - window * seconds; return { name, max, seconds, window, elapsed, inView: 1 - elapsed / seconds } })
const beforeOf = (s: Slot) => sql<number>`coalesce((select p.count from rate_limits p where p.key = rate_limits.key and p."window" = ${s.window - 1}), 0)`
type Hit = { count: number; before: number } | undefined
export const hit = (db: Db, name: LimitName, who: SQLWrapper, now = Date.now()): Promise<Hit[]> => Promise.all(slotsOf(name, now).map(async s => {
  const before = beforeOf(s)
  const [added] = await db.insert(rateLimits).select(sql`select ${`${name}/${s.seconds}:`}::text || o.who, ${s.window}::int, 1, ${new Date((s.window + 2) * s.seconds * 1000).toISOString()}::timestamptz from ${who} o`)
    .onConflictDoUpdate({ target: [rateLimits.key, rateLimits.window], set: { count: sql`${rateLimits.count} + 1` }, setWhere: sql`${rateLimits.count} + 1 + ${before} * ${s.inView}::float8 <= ${s.max}` })
    .returning({ count: rateLimits.count, before })
  return added
}))
export async function settle(db: Db, name: LimitName, who: string, hits: Hit[], now = Date.now(), mark = who): Promise<Quota> {
  const all = await Promise.all(slotsOf(name, now).map(async (s, i): Promise<Quota> => {
    const { max, seconds, elapsed, inView } = s, added = hits[i]
    if (added && added.count + added.before * inView <= max) return { limit: max, remaining: Math.floor(max - added.count - added.before * inView), reset: Math.ceil(seconds - elapsed) }
    const [r] = added ? [added] : await db.select({ count: rateLimits.count, before: beforeOf(s) }).from(rateLimits).where(and(eq(rateLimits.key, `${name}/${seconds}:${who}`), eq(rateLimits.window, s.window)))
    const count = r?.count ?? max, room = max - 1 - count
    const wait = Math.max(1, Math.ceil(room >= 0 && r?.before ? seconds * (1 - room / r.before) - elapsed : seconds - elapsed + seconds * (1 - (max - 1) / count)))
    log('warn', 'limit reached', { limit: name, wait })
    if (blocked.size > 10_000) blocked.clear()
    blocked.set(`${name}:${mark}`, now + wait * 1000)
    throw tooMany(wait)
  }))
  return all.reduce((a, b) => (b.remaining < a.remaining ? b : a))
}
export async function spend(db: Db, name: LimitName, who: string, now = Date.now()): Promise<Quota> {
  assertNotBlocked(name, who, now)
  return settle(db, name, who, await together(db, one => hit(one, name, sql`(select ${who}::text as who)`, now)), now)
}
export async function mayUseAi(db: Db, user: { id: string; email: string | null }, net: string, now = Date.now()): Promise<boolean> {
  const counts: [LimitName, string][] = [['aiNetwork', net], ...(user.email ? [] : [['aiGuest', user.id], ['aiGuests', 'all']] as [LimitName, string][]), ['aiAll', 'all']]
  // The narrow counts go first, so someone who is over their own limit takes nothing from everyone else's.
  for (const [name, who] of counts) if (!(await within(db, name, who, now))) return false
  return true
}
export const within = (db: Db, name: LimitName, who: string, now = Date.now()) => spend(db, name, who, now).then(() => true, e => { if (e instanceof AppError) return false; throw e })
