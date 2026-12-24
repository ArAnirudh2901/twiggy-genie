import { isLive, ordersById } from '@/server/commerce'
import { AppError } from '@/server/errors'
import { signedIn } from '@/server/http'

export const maxDuration = 300
const CLOSE_AFTER = 270_000, RECHECK = 8000, MOST = 10, OPEN_EACH = 6, OPEN_ALL = 400
/** Connections open on this server, by person. Each one costs a database read every few seconds, so nobody may pile them up. */
const open = new Map<string, number>()
let total = 0
/** Pushes every order named in `ids` at the exact second its next stage is due, over one connection. The browser reconnects by itself when the function's time is up. */
export const GET = signedIn('stream', async ({ request, db, session }) => {
    const ids = [...new Set((new URL(request.url).searchParams.get('ids') ?? '').split(',').filter(Boolean))].slice(0, MOST)
    const read = () => ordersById(db, session.user.id, ids), first = ids.length ? await read() : []
    if (!first.length) throw new AppError('NOT_FOUND', 'No order of yours has that id.')
    const who = session.user.id, count = open.get(who) ?? 0
    if (count >= OPEN_EACH || total >= OPEN_ALL) throw new AppError('BUSY', 'Too many pages are watching this order.')
    open.set(who, count + 1); total++
    // A closed tab gives its place back at once, not at the next check.
    const gone = new AbortController(), close = () => gone.abort()
    let left = false
    const leave = () => { if (left) return; left = true; request.signal.removeEventListener('abort', close); total--; const n = (open.get(who) ?? 1) - 1; if (n) open.set(who, n); else open.delete(who) }
    gone.signal.addEventListener('abort', leave, { once: true })
    if (request.signal.aborted) close(); else request.signal.addEventListener('abort', close, { once: true })
    const encoder = new TextEncoder(), started = Date.now()
    return new Response(new ReadableStream<Uint8Array>({
      async start(out) {
        const send = (o: unknown) => out.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`))
        try {
          out.enqueue(encoder.encode('retry: 1500\n\n')); first.forEach(send)
          let last = first
          while (!gone.signal.aborted && Date.now() - started < CLOSE_AFTER && last.some(isLive)) {
            const due = last.filter(isLive).flatMap(o => o.timeline.map(t => Date.parse(t.at) - Date.now())).filter(ms => ms > 0)
            await new Promise<void>(r => { const done = () => { clearTimeout(timer); gone.signal.removeEventListener('abort', done); r() }, timer = setTimeout(done, Math.min(RECHECK, Math.max(50, Math.min(...due, RECHECK) + 30))); gone.signal.addEventListener('abort', done, { once: true }) })
            if (gone.signal.aborted) break
            const now = await read(), changed = now.filter(o => o.status !== last.find(l => l.order_id === o.order_id)?.status)
            if (changed.length) changed.forEach(send); else out.enqueue(encoder.encode(': waiting\n\n'))
            last = now
          }
          out.close()
        } catch { try { out.close() } catch { /* browser already left */ } } finally { leave() }
      },
      cancel: close,
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } })
})
