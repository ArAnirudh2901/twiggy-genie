import { clipName } from '@/domain/clips'
import { isPersonal, speak } from '@/server/agent/speak'
import { lastReply } from '@/server/chats'
import { chatFrom, signedIn } from '@/server/http'
import { mayUseAi, network } from '@/server/limits'

export const maxDuration = 30
const nothing = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })

export const POST = signedIn('speak', async ({ request, db, session }) => {
  const chat = chatFrom(request.headers), text = chat && (await lastReply(db, session.user.id, chat))?.trim()
  // After a failed turn the stored reply is an older one, so the browser names the text it shows.
  if (!text || request.headers.get('x-twiggy-reply') !== clipName(text) || isPersonal(text, session.user) || !(await mayUseAi(db, session.user, network(request)))) return nothing()
  const sound = await speak(text, request.signal)
  return sound ? new Response(sound, { headers: { 'Content-Type': 'audio/l16;rate=24000', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } }) : nothing()
})
