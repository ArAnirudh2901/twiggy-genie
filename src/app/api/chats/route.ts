import { z } from 'zod'
import { assertMember } from '@/server/auth'
import { startChat } from '@/server/chats'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'
import { screenOf } from '@/server/screen'

const input = z.object({ incognito: z.boolean().default(false), used: z.array(z.uuid()).max(50).default([]) })
export const POST = signedIn('newChat', async ({ request, db, session }) => {
  const { incognito, used } = await readJson(request, input)
  if (incognito) assertMember(session.user)
  const chat = await startChat(db, session.user.id, incognito, used)
  return Response.json({ id: chat.id, ...(await screenOf(db, session, chat)) }, { headers: { 'Cache-Control': 'no-store' } })
})
