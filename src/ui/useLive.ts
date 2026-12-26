import { useEffect, useRef } from 'react'
import type { OrderView } from '@/server/commerce'
import { serverNow, signed, streamed } from './api'

type Live = { orders: OrderView[] }
const SILENT_MS = 40_000
export function useLive(ids: string, on: (orders: OrderView[]) => void) {
  const tell = useRef(on); tell.current = on
  useEffect(() => {
    if (!ids) return
    let timer: ReturnType<typeof setTimeout>, line: AbortController | undefined
    const watch = async () => {
      clearTimeout(timer); line?.abort()
      const mine = (line = new AbortController()); let wait = 15_000, silence: ReturnType<typeof setTimeout> | undefined
      const heard = () => { clearTimeout(silence); silence = setTimeout(() => void watch(), SILENT_MS) }
      try {
        const res = await signed(`/api/orders/live?ids=${ids}`, { headers: { accept: 'text/event-stream' }, signal: mine.signal })
        if (res.status === 401 || mine.signal.aborted) return
        if (res.headers.get('content-type')?.startsWith('text/event-stream')) { heard(); for await (const { orders } of streamed<Live>(res, heard)) tell.current(orders); wait = 1000 }
        else if (res.ok) {
          const { orders } = (await res.json()) as Live, due = orders.flatMap(o => o.timeline.filter(t => !t.done).map(t => Date.parse(t.at)))
          if (!mine.signal.aborted) tell.current(orders)
          wait = Math.min(60_000, Math.max(2000, Math.min(...due) - serverNow() + 1000))
        }
      } catch {} finally { clearTimeout(silence) }
      if (!mine.signal.aborted) timer = setTimeout(() => void watch(), wait)
    }
    const back = () => { if (!document.hidden) void watch() }
    void watch(); document.addEventListener('visibilitychange', back)
    return () => { clearTimeout(timer); line?.abort(); document.removeEventListener('visibilitychange', back) }
  }, [ids])
}
