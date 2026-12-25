import { sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { sweepIncognito } from './chats'
import { settleAll } from './referrals'
import type { Db } from './db/client'
import { approvals, changes, confirmations, oauthCodes, oauthGrants, oauthRefresh, oauthRequests, orders, passkeyChallenges, passkeys, rateLimits, tokens, traces, users } from './db/schema'

const BATCH = 2000, PEOPLE = 1000, BUDGET_MS = 40_000
/** Deletes in small batches, so the job never holds many locks and never runs into the query timeout. What does not fit into one night is left for the next. */
async function purge(db: Db, until: number, table: PgTable, where: SQL, batch = BATCH): Promise<number> {
  let total = 0
  while (performance.now() < until) {
    const r = await db.execute(sql`with gone as (delete from ${table} where ctid in (select ctid from ${table} where ${where} limit ${batch}) returning 1) select count(*)::int as n from gone`), n = Number((r as unknown as { rows: { n: number }[] }).rows[0]!.n)
    total += n
    if (n < batch) break
  }
  return total
}
/** Removes what nobody can use any more. Accounts with an email, and every order a person placed, stay. */
export async function sweep(db: Db, now = new Date()) {
  const ago = (days: number) => sql`${now.toISOString()}::timestamptz - make_interval(days => ${days}::int)`
  const until = performance.now() + BUDGET_MS
  await sweepIncognito(db, now)
  return {
    coupons_made: await settleAll(db, until, now),
    limits: await purge(db, until, rateLimits, sql`${rateLimits.expiresAt} < ${ago(0)}`),
    tokens: await purge(db, until, tokens, sql`${tokens.expiresAt} < ${ago(0)}`),
    confirmations: await purge(db, until, confirmations, sql`${confirmations.expiresAt} < ${ago(1)} and (${confirmations.orderId} is null or ${confirmations.expiresAt} < ${ago(30)})`),
    requests: await purge(db, until, oauthRequests, sql`${oauthRequests.expiresAt} < ${ago(0)}`),
    codes: await purge(db, until, oauthCodes, sql`${oauthCodes.expiresAt} < ${ago(1)}`),
    refresh: await purge(db, until, oauthRefresh, sql`${oauthRefresh.expiresAt} < ${ago(0)}`),
    apps: await purge(db, until, oauthGrants, sql`${oauthGrants.expiresAt} < ${ago(0)}`),
    challenges: await purge(db, until, passkeyChallenges, sql`${passkeyChallenges.expiresAt} < ${ago(0)}`),
    passkeys: await purge(db, until, passkeys, sql`${passkeys.removeAt} < ${ago(0)}`),
    changes: await purge(db, until, changes, sql`${changes.createdAt} < ${ago(90)}`),
    approvals: await purge(db, until, approvals, sql`${approvals.createdAt} < ${ago(90)}`),
    traces: await purge(db, until, traces, sql`${traces.createdAt} < ${ago(30)}`),
    // Test users live as long as their two-day token.
    evalUsers: await purge(db, until, users, sql`${users.isEval} and ${users.createdAt} < ${ago(3)}`, PEOPLE),
    // A guest whose sessions have all ended can never come back to the account.
    guests: await purge(db, until, users, sql`not ${users.isEval} and ${users.email} is null and ${users.createdAt} < ${ago(1)} and not exists (select 1 from ${tokens} where ${tokens.userId} = ${users.id}) and not exists (select 1 from ${orders} where ${orders.userId} = ${users.id})`, PEOPLE),
  }
}
