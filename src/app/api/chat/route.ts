import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import type { GenieEvent } from '@/domain/events'
import { runTurn, type TurnInput } from '@/server/agent/turn'
import { claimTurn, openChat } from '@/server/chats'
import { requireSession } from '@/server/http'
import { network, spend, within } from '@/server/limits'
import { log } from '@/server/log'
import { assertSameOrigin, readJson, serve, withQuota } from '@/server/pipeline'

export const maxDuration = 60
const dishId = z.string().regex(/^D\d{4}$/)
const body = z.object({ conversation_id: z.uuid().nullish(), input: z.union([z.object({ text: z.string().min(1).max(2000) }), z.object({ action: z.enum(['confirm', 'decline']) }), z.object({ action: z.literal('add'), dishId }), z.object({ action: z.literal('set'), dishId, quantity: z.number().int().min(0).max(20) })]) })

export const POST = serve(async request => {
  assertSameOrigin(request)
  const { conversation_id: named, input } = await readJson(request, body), first = await requireSession(named ?? undefined), { db, token } = first, { id } = first.session.user
  const quota = await spend(db, 'chat', id), conversationId = named ?? (await openChat(db, id)), turn = await claimTurn(db, id, conversationId)
  let { session } = first
  try { if (!named || turn.cartVersion !== session.cart.version) session = (await requireSession(conversationId)).session } catch (e) { await turn.release(); throw e }
  const encoder = new TextEncoder(), net = network(request)
  let open = true
  const stream = new ReadableStream<Uint8Array>({
    start(out) {
      const send = (e: GenieEvent | { type: 'error'; message: string }) => { if (open) try { out.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)) } catch { open = false } }
      // Keep going if the browser disconnects, so a confirmed order and its chat record are always finished.
      const work = (async () => {
        let last: GenieEvent | undefined
        try {
          // The final event waits for the release, so the next message is never refused by the one before it.
          for await (const e of runTurn({ db, token, session, conversationId, background: waitUntil, mayAskModel: () => within(db, 'aiNetwork', net) }, input as TurnInput)) if (e.type === 'done') last = e; else send(e)
        } catch (e) { log('error', 'turn failed', {}, e); await turn.release(); send({ type: 'error', message: 'Something failed on our side. Nothing new was ordered. Try again.' }) }
        if (last) { await turn.release(); send(last) }
        if (open) { open = false; out.close() }
      })()
      waitUntil(work)
    },
    cancel() { open = false },
  })
  return withQuota(new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', 'X-Conversation-Id': conversationId } }), quota)
})
