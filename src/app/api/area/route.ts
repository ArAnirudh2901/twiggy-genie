import { z } from 'zod'
import { CITIES } from '@/domain/types'
import { areaAt, findAreas } from '@/server/area'
import { open } from '@/server/http'
import { spend } from '@/server/limits'
import { readJson } from '@/server/pipeline'

const input = z.union([z.object({ text: z.string().max(100), city: z.enum(CITIES) }), z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(1e8).optional() })])
/** Names a spot with its address, or finds one by name. Sent as POST, so where someone is never ends up in a web address or a log. */
export const POST = open('area', async ({ request, db }) => {
  const a = await readJson(request, input)
  await spend(db, 'areaAll', 'all')
  return Response.json('text' in a ? { areas: await findAreas(a.text, a.city) } : await areaAt(a, a.accuracy), { headers: { 'Cache-Control': 'no-store' } })
})
