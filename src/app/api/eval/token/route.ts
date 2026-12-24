import { createEvalUser, evalProfile } from '@/server/auth'
import { open } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const dynamic = 'force-dynamic'
/** Contract endpoint for automated tests: a fresh, isolated user for each call. */
export const POST = open('evalToken', async ({ request, db }) => Response.json({ token: (await createEvalUser(db, await readJson(request, evalProfile))).token }, { headers: { 'Cache-Control': 'no-store' } }))
