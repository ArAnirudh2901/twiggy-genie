import { sql } from 'drizzle-orm'
import { aiHealth } from '@/server/agent/models'
import { open } from '@/server/http'

export const dynamic = 'force-dynamic'
/** For uptime checks. It answers 200 only when the database answers too, and 503 when it does not. `?ai` also asks Google and the backup company whether they take our keys. */
export const GET = open('visitor', async ({ request, db }) => {
  const started = performance.now()
  await db.execute(sql`select 1`)
  const ai = new URL(request.url).searchParams.has('ai') ? await aiHealth() : {}
  return Response.json({ ok: true, ...ai, database_ms: Math.round((performance.now() - started) * 10) / 10, version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local' }, { headers: { 'Cache-Control': 'no-store' } })
})
