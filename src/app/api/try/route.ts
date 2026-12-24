import { z } from 'zod'
import { CITIES } from '@/domain/types'
import { peek } from '@/server/agent/peek'
import { open } from '@/server/http'
import { readJson } from '@/server/pipeline'

const input = z.object({ text: z.string().trim().min(1).max(300), city: z.enum(CITIES).default('Bengaluru') })

/** Lets a visitor try the search before signing up. Sent as POST so nobody's allergies end up in a web address or a log. */
export const POST = open('visitor', async ({ request }) => {
  const { text, city } = await readJson(request, input)
  return Response.json(peek(text, city), { headers: { 'Cache-Control': 'no-store' } })
})
