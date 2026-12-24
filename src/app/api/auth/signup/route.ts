import { signUp, signUpInput } from '@/server/auth'
import { enter, open } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const POST = open('account', async ({ request, db }) => {
  return enter(db, (await signUp(db, await readJson(request, signUpInput))).token, 201)
})
