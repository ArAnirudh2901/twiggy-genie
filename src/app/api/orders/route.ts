import { z } from 'zod'
import { pastOrders } from '@/server/account'
import { signedIn } from '@/server/http'

const before = z.string().max(20).optional()
export const GET = signedIn('read', async ({ request, db, session }) => Response.json(await pastOrders(db, session, before.parse(new URL(request.url).searchParams.get('before') ?? undefined)), { headers: { 'Cache-Control': 'no-store' } }))
