import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { openLocalDb, openPool, type Db } from '@/server/db/client'
import * as schema from '@/server/db/schema'

export async function openTestDb(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL
  if (!url) return openLocalDb()
  const db = drizzle(openPool(url), { schema })
  await migrate(db, { migrationsFolder: './drizzle' })
  return db as unknown as Db
}
