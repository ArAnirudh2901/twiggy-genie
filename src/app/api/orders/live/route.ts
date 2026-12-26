import { ordersById } from '@/server/commerce'
import { members } from '@/server/http'

const MOST = 10
export const GET = members('read', async ({ request, db, session }) => {
  const ids = [...new Set((new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean))].slice(0, MOST)
  return Response.json({ orders: ids.length ? await ordersById(db, session.user.id, ids) : [] }, { headers: { 'Cache-Control': 'no-store' } })
})
