import { z } from 'zod'
import { deviceOf } from '@/server/device'
import { askGoogle } from '@/server/google'
import { open, originOf } from '@/server/http'
import { readRequest } from '@/server/oauth'
import { readJson } from '@/server/pipeline'

const input = z.object({ keep: z.boolean().default(false), request: z.string().regex(/^[\w-]{43}$/).nullish() })
/** Step one: tells the page where to go. The browser's key goes along inside the sealed state, so only this browser can finish. */
export const POST = open('visitor', async ({ request, db }) => {
  const { key } = deviceOf(request), { keep, request: waiting } = await readJson(request, input)
  // Nobody should log in for an app that has stopped waiting.
  if (waiting) await readRequest(db, waiting)
  return Response.json({ url: askGoogle(originOf(request), { keep, key, request: waiting ?? null }) }, { headers: { 'Cache-Control': 'no-store' } })
})
