import { changePassword, passwordInput } from '@/server/auth'
import { signedIn } from '@/server/http'
import { spend } from '@/server/limits'
import { readJson } from '@/server/pipeline'

export const POST = signedIn('write', async ({ request, db, session, token }) => {
  const input = await readJson(request, passwordInput)
  await spend(db, 'login', session.user.id)
  await changePassword(db, session.user, token, input)
  return Response.json({ ok: true })
})
