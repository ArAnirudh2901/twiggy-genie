import { ordersById } from '@/server/commerce'
import { signedIn } from '@/server/http'

const MOST = 10
/** How the orders named in `ids` are doing. The page asks again when the next stage is due, so no connection has to stay open for the whole delivery. */
export const GET = signedIn('read', async ({ request, db, session }) => {
  const ids = [...new Set((new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean))].slice(0, MOST)
  return Response.json({ orders: ids.length ? await ordersById(db, session.user.id, ids) : [] }, { headers: { 'Cache-Control': 'no-store' } })
})
