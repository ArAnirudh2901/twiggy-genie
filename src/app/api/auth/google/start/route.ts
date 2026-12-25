import { z } from 'zod'
import { deviceOf } from '@/server/device'
import { askGoogle, seal } from '@/server/google'
import { hold, TICKET } from '@/server/google-steps'
import { open, originOf } from '@/server/http'
import { readJson } from '@/server/pipeline'

const input = z.object({ keep: z.boolean().default(false), request: z.string().regex(/^[\w-]{43}$/).nullish() })
/** Step one: tells the page where to go. The browser's key goes into the sealed ticket, so the login that comes back belongs to this browser. */
export const POST = open('visitor', async ({ request }) => {
  const device = deviceOf(request), { keep, request: waiting } = await readJson(request, input), { url, ticket } = askGoogle(originOf(request), { keep, device, request: waiting ?? null })
  await hold(TICKET, seal('ticket', ticket))
  return Response.json({ url }, { headers: { 'Cache-Control': 'no-store' } })
})
