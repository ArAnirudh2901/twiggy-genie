import { createHash, randomInt } from 'node:crypto'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { REFERRAL } from '@/domain/offers'
import { SITE } from '@/site'
import type { User } from './auth'
import { atomic, isTaken, type Db } from './db/client'
import { coupons, orderEvents, orders, referrals, tokens, users } from './db/schema'
import { AppError } from './errors'
import { log } from './log'

const DAY = 86_400_000, NEW_FOR = 7 * DAY
/** No I, L, O or U, so nobody misreads a code or gets a rude one. 32^8 is about a trillion. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
export const newCode = () => Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
/** Reads a code the way a person may have typed it. */
export const readCode = (raw: string) => { const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); return c.length === 8 && [...c].every(x => LETTERS.includes(x)) ? c : null }

/** A person's own code, made when they first ask for it. The database refuses a code that anyone else has. */
export async function codeOf(db: Db, userId: string, make = newCode): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const [had] = await db.select({ code: users.referralCode }).from(users).where(eq(users.id, userId))
    if (had?.code) return had.code
    try { await db.update(users).set({ referralCode: make() }).where(and(eq(users.id, userId), isNull(users.referralCode))) } catch (e) { if (!isTaken(e, 'users_referral_code_unique')) throw e }
  }
  const [had] = await db.select({ code: users.referralCode }).from(users).where(eq(users.id, userId))
  if (!had?.code) throw new AppError('UNAVAILABLE', 'No code could be made right now. Try again.')
  return had.code
}

/** Joins a new person to whoever invited them. Once in their life, before their first order, and only with a Google account, which is hard to make in numbers. */
export async function join(db: Db, friend: User, raw: string, now = new Date()): Promise<{ from: string }> {
  if (!friend.googleId) throw new AppError('INVALID_INPUT', 'Continue with Google first. An invitation counts only for a Google account.')
  const code = readCode(raw), [host] = code ? await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.referralCode, code)) : []
  if (!host) throw new AppError('NOT_FOUND', 'No one has that invitation code.')
  if (host.id === friend.id) throw new AppError('INVALID_INPUT', 'This is your own code. Send it to a friend.')
  const [f] = await db.select({
    ordered: sql<boolean>`exists (select 1 from ${orders} where ${orders.userId} = ${friend.id})`,
    // The same browser was logged in to both accounts, so this is one person.
    shared: sql<boolean>`exists (select 1 from ${tokens} a join ${tokens} b on a.device_key = b.device_key where a.user_id = ${friend.id} and b.user_id = ${host.id})`,
  }).from(users).where(eq(users.id, friend.id))
  if (f?.ordered || now.getTime() - friend.createdAt.getTime() > NEW_FOR) throw new AppError('CONFLICT', 'An invitation only works for someone new, before their first order.')
  if (f?.shared) throw new AppError('CONFLICT', 'You cannot invite yourself with a second account.')
  const [row] = await db.insert(referrals).values({ friendId: friend.id, referrerId: host.id, createdAt: now }).onConflictDoNothing().returning({ id: referrals.friendId })
  if (!row) throw new AppError('CONFLICT', 'You already used an invitation.')
  return { from: host.name.split(/\s+/)[0]!.slice(0, 20) }
}

/** The friend's food really arrived, and they paid enough for it. An incognito order does not count, because a coupon would tell the host about it. */
const arrived = (now: Date) => sql`exists (select 1 from ${orders} where ${orders.userId} = ${referrals.friendId} and not ${orders.private} and ${orders.total} >= ${REFERRAL.friendMin} and exists (select 1 from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${orderEvents.status} = 'DELIVERED' and ${orderEvents.at} <= ${now.toISOString()}::timestamptz) and not exists (select 1 from ${orderEvents} where ${orderEvents.orderId} = ${orders.id} and ${orderEvents.status} = 'CANCELLED'))`
/** Turns invitations that worked out into coupons. The lock on the person makes the monthly limit hold even when two friends' food arrives at once. Those over the limit wait for a later month. */
export async function settleReferrals(db: Db, userId: string, now = new Date()): Promise<number> {
  const due = db.select({ friendId: referrals.friendId, google: users.googleId }).from(referrals).innerJoin(users, eq(users.id, referrals.friendId)).where(and(eq(referrals.referrerId, userId), isNull(referrals.settledAt), arrived(now)))
  if (!(await due.limit(1)).length) return 0
  return atomic(db, async tx => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update')
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(coupons).where(and(eq(coupons.userId, userId), gt(coupons.createdAt, new Date(now.getTime() - REFERRAL.perDays * DAY))))
    let left = REFERRAL.most - n!.n, made = 0
    for (const f of await tx.select({ friendId: referrals.friendId, google: users.googleId }).from(referrals).innerJoin(users, eq(users.id, referrals.friendId)).where(and(eq(referrals.referrerId, userId), isNull(referrals.settledAt), arrived(now))).orderBy(referrals.createdAt)) {
      if (left <= 0) break
      // Named after the Google account, so deleting an account and joining again earns nothing.
      const source = createHash('sha256').update(`referral:${f.google ?? f.friendId}`).digest('hex')
      const given = await tx.insert(coupons).values({ userId, amount: REFERRAL.amount, source, createdAt: now, expiresAt: new Date(now.getTime() + REFERRAL.days * DAY) }).onConflictDoNothing().returning({ id: coupons.id })
      await tx.update(referrals).set({ settledAt: now }).where(eq(referrals.friendId, f.friendId))
      left -= given.length; made += given.length
    }
    return made
  })
}
/** The nightly turn for people who have not opened the app since. */
export async function settleAll(db: Db, until: number, now = new Date()): Promise<number> {
  let made = 0
  for (const { id } of await db.selectDistinct({ id: referrals.referrerId }).from(referrals).where(and(isNull(referrals.settledAt), arrived(now))).limit(500)) {
    if (performance.now() > until) break
    made += await settleReferrals(db, id, now).catch(e => { log('warn', 'coupon not made', {}, e); return 0 })
  }
  return made
}

export async function invite(db: Db, user: User, now = new Date()) {
  await settleReferrals(db, user.id, now)
  const code = user.referralCode ?? (await codeOf(db, user.id))
  const [mine, [count]] = await Promise.all([
    db.select({ amount: coupons.amount, expiresAt: coupons.expiresAt, usedAt: coupons.usedAt }).from(coupons).where(eq(coupons.userId, user.id)).orderBy(coupons.expiresAt).limit(200),
    db.select({ waiting: sql<number>`count(*)::int` }).from(referrals).where(and(eq(referrals.referrerId, user.id), isNull(referrals.settledAt))),
  ])
  return { code, link: `${SITE}/?ref=${code}`, waiting: count!.waiting, earned: mine.reduce((s, c) => s + c.amount, 0), ready: mine.filter(c => !c.usedAt && c.expiresAt > now).map(c => ({ amount: c.amount, expires_at: c.expiresAt.toISOString() })), rules: { min_order: REFERRAL.minOrder, friend_min: REFERRAL.friendMin, days: REFERRAL.days, most: REFERRAL.most, per_days: REFERRAL.perDays } }
}
export type Invite = Awaited<ReturnType<typeof invite>>
