import { z } from 'zod'
import { reorder } from '@/server/commerce'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

const input = z.object({ order_id: z.string().max(20) })
export const POST = signedIn('write', async ({ request, db, session }) => Response.json(await reorder(db, session, (await readJson(request, input)).order_id)))
