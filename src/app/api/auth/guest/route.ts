import { createGuest, evalProfile } from '@/server/auth'
import { open, setSession } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const POST = open('account', async ({ request, db }) => {
  await setSession((await createGuest(db, await readJson(request, evalProfile))).token)
  return Response.json({ ok: true }, { status: 201 })
})
