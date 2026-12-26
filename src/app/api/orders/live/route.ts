import { authenticate } from '@/server/auth'
import { isLive, ordersById } from '@/server/commerce'
import { members } from '@/server/http'
import { canWatch, watchOrders } from '@/server/watch'

export const maxDuration = 300
const MOST = 10
export const GET = members('read', async ({ request, db, token, session }) => {
  const ids = [...new Set((new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean))].slice(0, MOST)
  const read = () => ordersById(db, session.user.id, ids), orders = ids.length ? await read() : []
  if (!request.headers.get('accept')?.includes('text/event-stream') || !orders.some(isLive) || !canWatch()) return Response.json({ orders }, { headers: { 'Cache-Control': 'no-store' } })
  const still = async () => ((await authenticate(db, token, ['session'])) ? read() : null)
  return new Response(watchOrders(orders, still, request.signal), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } })
})
