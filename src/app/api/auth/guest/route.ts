import { createGuest, evalProfile } from '@/server/auth'
import { enter, open } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const POST = open('account', async ({ request, db }) => {
  return enter(db, (await createGuest(db, await readJson(request, evalProfile))).token, 201)
})
