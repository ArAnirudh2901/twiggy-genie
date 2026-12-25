import { attachDatabasePool } from '@vercel/functions'
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres'
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core'
import { Pool, type PoolClient } from 'pg'
import { log } from '../log'
import * as schema from './schema'

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>
const cache = globalThis as unknown as { twiggyDb?: Promise<Db> }

const AGAIN = new Set(['40001', '40P01', '57P01', '57P02', '57P03', '53300', '08000', '08001', '08003', '08004', '08006', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE'])
const SLOW = new Set(['57014', '55P03', '25P03', 'ETIMEDOUT']), SLOW_TEXT = /timeout exceeded when trying to connect|Query read timeout|due to connection timeout/
const cause = (e: unknown) => ((e as Error)?.cause ?? e) as Error & { code?: string }
const worthRetrying = (e: unknown) => { const c = cause(e); return AGAIN.has(c?.code ?? '') || (/^Connection terminated/.test(c?.message ?? '') && !SLOW_TEXT.test(c.message)) }
export const isTaken = (e: unknown, constraint: string) => cause(e)?.code === '23505' && (cause(e) as { constraint?: string }).constraint === constraint
export const isTransient = (e: unknown) => worthRetrying(e) || SLOW.has(cause(e)?.code ?? '') || SLOW_TEXT.test(cause(e)?.message ?? '')
export async function steady<T>(work: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await work() } catch (e) {
      if (i === 2 || !worthRetrying(e)) throw e
      log('warn', 'database retry', { attempt: i + 1 }, e)
      await new Promise(r => setTimeout(r, 50 * 4 ** i * (0.5 + Math.random())))
    }
  }
}

const lines = new WeakMap<PoolClient, Db>()
const lineOf = (c: PoolClient) => { let db = lines.get(c); if (!db) lines.set(c, (db = drizzlePg(c, { schema }) as unknown as Db)); return db }
const poolOf = (db: Db) => { const c = (db as unknown as { $client?: unknown }).$client; return c instanceof Pool ? c : null }
export async function together<T>(db: Db, work: (one: Db) => Promise<T>): Promise<T> {
  const pool = poolOf(db)
  if (!pool) return work(db)
  const client = await pool.connect()
  // After a failure other answers may still be on their way, so that connection is not used again.
  try { const out = await work(lineOf(client)); client.release(); return out } catch (e) { client.release(true); throw e }
}
type Last = <W extends PromiseLike<unknown>[]>(...writes: W) => Promise<{ -readonly [K in keyof W]: Awaited<W[K]> }>
// BEGIN travels with the first query and COMMIT with the last ones. COMMIT after an error is a rollback.
export async function atomic<T>(db: Db, work: (tx: Db, last: Last) => Promise<T>): Promise<T> {
  const pool = poolOf(db)
  if (!pool) return db.transaction(tx => work(tx as unknown as Db, (...writes) => Promise.all(writes)))
  const client = await pool.connect(), send = (q: string) => { const p = client.query(q); p.catch(() => {}); return p }
  let open = true
  try {
    const begin = send('begin'), out = await work(lineOf(client), async (...writes) => {
      const sent = Promise.all(writes.map(w => w.then(x => x)))
      open = false
      const [done] = await Promise.all([sent, begin, send('commit')])
      return done as never
    })
    if (open) await Promise.all([begin, send('commit')])
    client.release()
    return out
  } catch (e) { await send('rollback').then(() => client.release(), () => client.release(true)); throw e }
}

export const checkedTls = (url: string) => url.replace(/\bsslmode=(?:prefer|require|verify-ca)\b/, 'sslmode=verify-full')

export function openPool(url: string): Pool {
  const pool = new Pool({ connectionString: checkedTls(url), pipeline: true, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 5000, query_timeout: 10_000 })
  pool.on('error', e => log('warn', 'idle database connection lost', {}, e))
  return pool
}
async function connect(): Promise<Db> {
  const url = process.env.DATABASE_URL
  if (url) {
    const pool = openPool(url)
    attachDatabasePool(pool)
    return drizzlePg(pool, { schema }) as unknown as Db
  }
  if (process.env.VERCEL) throw new Error('DATABASE_URL is not set')
  return openLocalDb(process.env.NODE_ENV === 'test' ? undefined : '.data/pg')
}
export async function openLocalDb(dir?: string): Promise<Db> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([import('@electric-sql/pglite'), import('drizzle-orm/pglite'), import('drizzle-orm/pglite/migrator')])
  if (dir) await import('node:fs/promises').then(fs => fs.mkdir(dir, { recursive: true }))
  const db = drizzle(new PGlite(dir), { schema })
  await migrate(db, { migrationsFolder: './drizzle' })
  return db as unknown as Db
}
export const getDb = () => (cache.twiggyDb ??= connect().catch(e => { cache.twiggyDb = undefined; throw e }))
