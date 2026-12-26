import { isLive, type OrderView } from './commerce'

const MOST_OPEN = 200
let open = 0
export const canWatch = () => open < MOST_OPEN

/** Pushes the orders again whenever one of them changes. `read` answers null when the person is logged out. */
export function watchOrders(first: OrderView[], read: () => Promise<OrderView[] | null>, gone: AbortSignal, { look = 15_000, longest = 240_000 } = {}): ReadableStream<Uint8Array<ArrayBuffer>> {
  const encoder = new TextEncoder(), ends = Date.now() + longest
  let timer: ReturnType<typeof setTimeout> | undefined, over = false
  const end = () => { if (!over) { over = true; open--; clearTimeout(timer) } }
  open++
  return new ReadableStream({
    start(out) {
      let said = ''
      const close = () => { if (!over) { end(); try { out.close() } catch {} } }
      const tell = (orders: OrderView[] | null) => {
        if (over) return
        if (!orders) return close()
        const now = JSON.stringify({ orders })
        try { out.enqueue(encoder.encode(now === said ? ': still here\n\n' : `data: ${now}\n\n`)) } catch { return end() }
        said = now
        if (!orders.some(isLive) || Date.now() >= ends) return close()
        const due = Math.min(...orders.flatMap(o => o.timeline.filter(t => !t.done).map(t => Date.parse(t.at) - Date.now() + 50)))
        timer = setTimeout(() => void read().then(tell, close), Math.max(50, Math.min(look, due)))
      }
      gone.addEventListener('abort', close)
      if (gone.aborted) close(); else tell(first)
    },
    cancel: end,
  })
}
