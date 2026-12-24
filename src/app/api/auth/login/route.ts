import { waitUntil } from '@vercel/functions'
import { cookies } from 'next/headers'
import { logIn, logInInput, revokeToken } from '@/server/auth'
import { COOKIE, enter, open } from '@/server/http'
import { emailKey, spend } from '@/server/limits'
import { log } from '@/server/log'
import { readJson } from '@/server/pipeline'

/** The tight limit is per email and network, so a stranger who guesses passwords cannot lock the owner out from elsewhere. */
export const POST = open('loginNetwork', async ({ request, db, net }) => {
  const input = await readJson(request, logInInput), email = emailKey(input.email)
  await Promise.all([spend(db, 'login', `${email}@${net}`), spend(db, 'loginEmail', email)])
  const { token } = await logIn(db, input), before = (await cookies()).get(COOKIE)?.value
  // The login this browser had until now cannot be used again.
  if (before) waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
  return enter(db, token)
})
