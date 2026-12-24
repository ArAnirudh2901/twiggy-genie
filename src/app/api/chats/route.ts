import { z } from 'zod'
import { openChat } from '@/server/chats'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

const input = z.object({ incognito: z.boolean().default(false), used: z.array(z.uuid()).max(50).default([]) })
export const POST = signedIn('newChat', async ({ request, db, session }) => {
  const { incognito, used } = await readJson(request, input)
  return Response.json({ id: await openChat(db, session.user.id, incognito, used) })
})
