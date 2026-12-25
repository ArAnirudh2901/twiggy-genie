'use client'
import { useState } from 'react'
import type { OrderView } from '@/server/commerce'
import { api, isLive } from './api'
import { Track } from './Tiffin'
import { useLive } from './useLive'

/** One order, live, wherever it was placed from. An incognito order is shown nowhere else. */
export function Follow({ order, onOrder, onCancelled }: { order: OrderView; onOrder: (o: OrderView) => void; onCancelled: () => void }) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  useLive(isLive(order) ? order.order_id : '', ([o]) => { if (o) onOrder(o) })
  const cancel = async () => {
    setBusy(true); setError('')
    try { onOrder(await api<OrderView>(`/api/v1/orders/${order.order_id}/cancel`, {})); onCancelled() } catch (e) { setError((e as Error).message) }
    setAsking(false); setBusy(false)
  }
  return (
    <div className="setup">
      <Track order={order} tell={!order.incognito && isLive(order)} onCancel={asking ? undefined : () => setAsking(true)} />
      {asking && order.can_cancel && <div className="sheet-foot" role="group" aria-label="Cancel this order?"><p>Cancel this order from {order.restaurant.name}?</p><button className="btn danger" disabled={busy} onClick={() => void cancel()}>Yes, cancel it</button><button className="btn quiet" disabled={busy} onClick={() => setAsking(false)}>Keep my order</button></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {order.incognito && <p>This order is incognito and in no list. To see it again, keep its number, <b className="number">{order.order_id}</b>, and enter it at the end of your Orders page.</p>}
    </div>
  )
}
