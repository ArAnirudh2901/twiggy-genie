import { signUp, signUpInput } from '@/server/auth'
import { open, setSession } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const POST = open('account', async ({ request, db }) => {
  await setSession((await signUp(db, await readJson(request, signUpInput))).token)
  return Response.json({ ok: true }, { status: 201 })
})
