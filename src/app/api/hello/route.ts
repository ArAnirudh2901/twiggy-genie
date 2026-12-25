import { greet } from '@/server/account'
import { signedIn } from '@/server/http'

export const GET = signedIn('read', async ({ db, session }) => Response.json(await greet(db, session), { headers: { 'Cache-Control': 'no-store' } }))
