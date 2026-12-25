import { z } from 'zod'
import { endOne, waysIn } from '@/server/auth'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

const which = z.object({ id: z.union([z.uuid(), z.string().regex(/^[0-9a-f]{24}$/)]) })
/** Every browser and app that can use this account, and a way to end each of them. */
export const GET = signedIn('read', async ({ db, session, token }) => Response.json(await waysIn(db, session.user.id, token), { headers: { 'Cache-Control': 'no-store' } }))
export const DELETE = signedIn('write', async ({ request, db, session }) => { await endOne(db, session.user.id, (await readJson(request, which)).id); return Response.json({ ok: true }) })
