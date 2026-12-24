import { changePassword, passwordInput } from '@/server/auth'
import { signedIn } from '@/server/http'
import { spend } from '@/server/limits'
import { readJson } from '@/server/pipeline'

/** Guesses at the current password count against the same limit as a login. */
export const POST = signedIn('write', async ({ request, db, session, token }) => {
  const input = await readJson(request, passwordInput)
  await spend(db, 'login', session.user.id)
  await changePassword(db, session.user, token, input)
  return Response.json({ ok: true })
})
