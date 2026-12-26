import { members } from '@/server/http'
import { invoices } from '@/server/invoice'
import { invoiceIn } from '@/server/mcp/schemas'

export const GET = members<{ id: string }>('read', async ({ db, session, params }) => {
  const { order_id } = invoiceIn.required({ order_id: true }).parse({ order_id: params.id })
  return Response.json((await invoices(db, session, { orderId: order_id })).invoices[0], { headers: { 'Cache-Control': 'no-store' } })
})
