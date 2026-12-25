import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import type { GenieEvent } from '@/domain/events'
import { runTurn, type TurnInput } from '@/server/agent/turn'
import { claimTurn, openChat } from '@/server/chats'
import { refresh, requireSession } from '@/server/http'
import { mayUseAi, network } from '@/server/limits'
import { log } from '@/server/log'
import { assertSameOrigin, readJson, serve, withQuota } from '@/server/pipeline'

export const maxDuration = 60
/** AI answers this server works on at once. Above it Genie answers by plain search, so a rush makes it simpler, not slower or down. */
const MOST_AT_ONCE = 40
let thinking = 0
const dishId = z.string().regex(/^D\d{4}$/)
const body = z.object({ conversation_id: z.uuid().nullish(), input: z.union([z.object({ text: z.string().min(1).max(2000) }), z.object({ action: z.enum(['confirm', 'decline', 'bill']) }), z.object({ action: z.literal('add'), dishId }), z.object({ action: z.literal('set'), dishId, quantity: z.number().int().min(0).max(20) })]) })

export const POST = serve(async request => {
  assertSameOrigin(request)
  const { conversation_id: named, input } = await readJson(request, body), first = await requireSession(request, 'chat', named ?? undefined), { db, token, quota } = first, { id } = first.session.user
  const conversationId = named ?? (await openChat(db, id)), turn = await claimTurn(db, id, conversationId)
  let { session } = first
  try { if (!named || turn.cartVersion !== session.cart.version) session = await refresh(first, conversationId) } catch (e) { await turn.release(); throw e }
  const encoder = new TextEncoder(), net = network(request)
  let open = true
  const stream = new ReadableStream<Uint8Array>({
    start(out) {
      const send = (e: GenieEvent | { type: 'error'; message: string }) => { if (open) try { out.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)) } catch { open = false } }
      // Keep going if the browser disconnects, so a confirmed order and its chat record are always finished.
      const work = (async () => {
        let last: GenieEvent | undefined, mine = 0
        const mayAskModel = async () => { if (thinking >= MOST_AT_ONCE) return false; thinking++; mine++; return mayUseAi(db, session.user, net) }
        try {
          // The final event waits for the release, so the next message is never refused by the one before it.
          for await (const e of runTurn({ db, token, session, conversationId, talk: turn.talk, background: waitUntil, mayAskModel }, input as TurnInput)) if (e.type === 'done') last = e; else send(e)
        } catch (e) { log('error', 'turn failed', {}, e); await turn.release(); send({ type: 'error', message: 'Something failed on our side. Nothing new was ordered. Try again.' }) } finally { thinking -= mine }
        if (last) { await turn.release(); send(last) }
        if (open) { open = false; out.close() }
      })()
      waitUntil(work)
    },
    cancel() { open = false },
  })
  return withQuota(new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Conversation-Id': conversationId } }), quota)
})
