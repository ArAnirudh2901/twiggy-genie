import { useEffect, useRef } from 'react'
import type { OrderView } from '@/server/commerce'
import { api, ApiError, serverNow } from './api'

/** Asks how these orders are doing when the next stage is due, and again whenever the person comes back to the page. `ids` is a list with commas. */
export function useLive(ids: string, on: (orders: OrderView[]) => void) {
  const tell = useRef(on); tell.current = on
  useEffect(() => {
    if (!ids) return
    let timer: ReturnType<typeof setTimeout>, over = false
    const ask = async () => {
      clearTimeout(timer); let wait = 15_000
      try {
        const { orders } = await api<{ orders: OrderView[] }>(`/api/orders/live?ids=${ids}`, undefined, 'GET', null)
        if (over) return
        tell.current(orders)
        const due = orders.flatMap(o => o.timeline.filter(t => !t.done).map(t => Date.parse(t.at))).sort((a, b) => a - b)[0]
        wait = Math.min(60_000, Math.max(2000, (due ?? Infinity) - serverNow() + 1000))
      } catch (e) { if (over || (e instanceof ApiError && e.status === 401)) return }
      timer = setTimeout(() => void ask(), wait)
    }
    const back = () => { if (!document.hidden) void ask() }
    void ask(); document.addEventListener('visibilitychange', back)
    return () => { over = true; clearTimeout(timer); document.removeEventListener('visibilitychange', back) }
  }, [ids])
}
