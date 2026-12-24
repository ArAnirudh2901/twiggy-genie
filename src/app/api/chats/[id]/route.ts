import { z } from 'zod'
import { deleteChat } from '@/server/chats'
import { signedIn } from '@/server/http'

export const DELETE = signedIn<{ id: string }>('write', async ({ db, session, params }) => {
  await deleteChat(db, session.user.id, z.uuid().parse(params.id))
  return Response.json({ ok: true })
})
