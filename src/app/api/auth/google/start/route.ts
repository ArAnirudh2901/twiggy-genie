import { z } from 'zod'
import { deviceOf } from '@/server/device'
import { askGoogle } from '@/server/google'
import { open, originOf } from '@/server/http'
import { readRequest } from '@/server/oauth'
import { readJson } from '@/server/pipeline'

const input = z.object({ request: z.string().regex(/^[\w-]{43}$/).nullish() })
export const POST = open('visitor', async ({ request, db }) => {
  const { key } = deviceOf(request), { request: waiting } = await readJson(request, input)
  if (waiting) await readRequest(db, waiting)
  return Response.json({ url: askGoogle(originOf(request), { key, request: waiting ?? null }) }, { headers: { 'Cache-Control': 'no-store' } })
})
