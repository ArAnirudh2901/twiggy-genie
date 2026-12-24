import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { checkedTls } from '@/server/db/client'

// Runs before every production build on Vercel, against the direct (not pooled) Neon address. By hand: bun run db:migrate
const url = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL
if (!url) { console.error('Set DATABASE_URL_UNPOOLED or DATABASE_URL first.'); process.exit(1) }
if (new URL(url).hostname.includes('-pooler')) { console.error('This is the pooled address. Set DATABASE_URL_UNPOOLED to the direct one.'); process.exit(1) }
const pool = new pg.Pool({ connectionString: checkedTls(url), max: 1 })
await pool.query('set statement_timeout = 0')
await migrate(drizzle(pool), { migrationsFolder: 'drizzle' })
// The pooler refuses these as connection options, so they belong to the role. The app's own query timeout is longer, so the database gives up first and frees its locks.
for (const [name, value] of [['statement_timeout', '8s'], ['lock_timeout', '4s'], ['idle_in_transaction_session_timeout', '15s']]) await pool.query(`alter role current_user set ${name} = '${value}'`)
await pool.end()
console.log('Database is up to date.')
