import { createGuest, evalProfile } from '@/server/auth'
import { deviceOf } from '@/server/device'
import { enter, open } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const POST = open('account', async ({ request, db }) => {
  const device = deviceOf(request)
  return enter(db, (await createGuest(db, await readJson(request, evalProfile))).token, device, 201)
})
