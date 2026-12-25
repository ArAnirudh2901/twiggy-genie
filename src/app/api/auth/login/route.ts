import { waitUntil } from '@vercel/functions'
import { logIn, logInInput, revokeToken } from '@/server/auth'
import { deviceOf } from '@/server/device'
import { cookieToken, enter, open } from '@/server/http'
import { emailKey, spend } from '@/server/limits'
import { log } from '@/server/log'
import { readJson } from '@/server/pipeline'

/** The tight limit is per email and network, so a stranger who guesses passwords cannot lock the owner out from elsewhere. */
export const POST = open('loginNetwork', async ({ request, db, net }) => {
  const device = deviceOf(request), input = await readJson(request, logInInput), email = emailKey(input.email)
  await Promise.all([spend(db, 'login', `${email}@${net}`), spend(db, 'loginEmail', email)])
  const { token } = await logIn(db, input), before = await cookieToken()
  // The login this browser had until now cannot be used again.
  if (before) waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
  return enter(db, token, device)
})
