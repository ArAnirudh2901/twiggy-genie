import { z } from 'zod'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'
import { decideChange, decisionInput } from '@/server/profile'

/** The person's answer to a change that an agent asked for. Apps have no way to call this. */
export const POST = signedIn('write', async ({ request, db, session }) => {
  const { id, ...answer } = await readJson(request, decisionInput.extend({ id: z.uuid() }))
  await decideChange(db, session.user.id, id, answer)
  return Response.json({ ok: true })
})
