import { greet } from '@/server/account'
import { signedIn } from '@/server/http'

/** Lets the front page, one static file, greet whoever is logged in. */
export const GET = signedIn('read', async ({ db, session }) => Response.json(await greet(db, session), { headers: { 'Cache-Control': 'no-store' } }))
