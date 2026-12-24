import { logIn, logInInput } from '@/server/auth'
import { enter, open } from '@/server/http'
import { emailKey, spend } from '@/server/limits'
import { readJson } from '@/server/pipeline'

/** The tight limit is per email and network, so a stranger who guesses passwords cannot lock the owner out from elsewhere. */
export const POST = open('loginNetwork', async ({ request, db, net }) => {
  const input = await readJson(request, logInInput), email = emailKey(input.email)
  await Promise.all([spend(db, 'login', `${email}@${net}`), spend(db, 'loginEmail', email)])
  return enter(db, (await logIn(db, input)).token)
})
