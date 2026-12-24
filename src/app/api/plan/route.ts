import { z } from 'zod'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'
import { clearPlan, makePlan, swapDay } from '@/server/plan'

const input = z.union([z.object({ max_price: z.number().int().min(50).max(5000) }), z.object({ swap: z.iso.date() })])
export const POST = signedIn('write', async ({ request, db, session }) => {
  const body = await readJson(request, input)
  return Response.json({ plan: 'swap' in body ? await swapDay(db, session, body.swap) : await makePlan(db, session, body.max_price) })
})
export const DELETE = signedIn('write', async ({ db, session }) => { await clearPlan(db, session); return Response.json({ plan: [] }) })
