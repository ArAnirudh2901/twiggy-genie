import { takeout } from '@/server/account'
import { signedIn } from '@/server/http'

export const GET = signedIn('download', async ({ db, session }) => new Response(JSON.stringify(await takeout(db, session), null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="twiggy-genie-data.json"', 'Cache-Control': 'no-store' } }))
