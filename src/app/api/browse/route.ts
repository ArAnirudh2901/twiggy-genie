import { paceOf, rulesFor } from '@/server/commerce'
import { signedIn } from '@/server/http'
import { menuFor } from '@/server/menu'

export const GET = signedIn('read', async ({ session: { user, cart } }) => Response.json(menuFor(user.city, user, rulesFor(user, cart), paceOf(user)), { headers: { 'Cache-Control': 'no-store' } }))
