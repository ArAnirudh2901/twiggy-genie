import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { openLocalDb, type Db } from '@/server/db/client'
import * as schema from '@/server/db/schema'

/** The built-in database runs one transaction at a time. Set TEST_DATABASE_URL to an empty Postgres to test the locks as well. */
export async function openTestDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL
  if (!url) return openLocalDb()
  const db = drizzle(new Pool({ connectionString: url, max: 5 }), { schema })
  await migrate(db, { migrationsFolder: './drizzle' })
  return db as unknown as Db
}
