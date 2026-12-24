import { waitUntil } from '@vercel/functions'
import { cookies } from 'next/headers'
import { enterGoogle, revokeToken } from '@/server/auth'
import { googleUser, seal, unseal } from '@/server/google'
import { backWith, goTo, hold, PENDING, take, TICKET } from '@/server/google-steps'
import { COOKIE, guestHere, open, originOf, setSession } from '@/server/http'
import { log } from '@/server/log'

/** Step two: Google sends the browser back with a one-time code, or with an error if the person said no. */
export const GET = open('loginNetwork', async ({ request, db }) => {
  const q = new URL(request.url).searchParams, ticket = unseal('ticket', await take(TICKET)), code = q.get('code')
  if (q.has('error')) return goTo('/genie?google=cancelled')
  // Without the matching ticket this visit did not start in this browser, so nobody can be logged in to a stranger's account.
  if (!ticket || !code || q.get('state') !== ticket.state) return goTo('/genie?google=expired')
  const g = await googleUser(originOf(request), code, ticket), before = (await cookies()).get(COOKIE)?.value, done = await enterGoogle(db, g, await guestHere(db), ticket.keep)
  if (done.how === 'new') await hold(PENDING, seal('pending', g))
  else {
    await setSession(done.token)
    if (before && done.how !== 'kept') waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
  }
  return goTo(`/genie?google=${done.how}`)
}, backWith)
