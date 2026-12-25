import { waitUntil } from '@vercel/functions'
import { enterGoogle, revokeToken } from '@/server/auth'
import { AppError } from '@/server/errors'
import { googleUser, seal, unseal } from '@/server/google'
import { backTo, backWith, goTo, hold, howItFailed, PENDING, take, TICKET } from '@/server/google-steps'
import { cookieToken, guestHere, open, originOf, setSession } from '@/server/http'
import { log } from '@/server/log'
import { explain } from '@/server/pipeline'

/** Step two: Google sends the browser back with a one-time code, or with an error if the person said no. */
export const GET = open('loginNetwork', async ({ request, db }) => {
  const q = new URL(request.url).searchParams, ticket = unseal('ticket', await take(TICKET)), code = q.get('code')
  // Without the matching ticket this visit did not start in this browser, so nobody can be logged in to a stranger's account.
  if (!ticket || q.get('state') !== ticket.state) return goTo(backTo(null, q.has('error') ? 'cancelled' : 'expired'))
  if (q.has('error') || !code) return goTo(backTo(ticket.request, 'cancelled'))
  const { device } = ticket
  try {
    const g = await googleUser(originOf(request), code, ticket), before = await cookieToken(), done = await enterGoogle(db, g, await guestHere(db, device.key), ticket.keep)
    if (done.how === 'new') await hold(PENDING, seal('pending', { ...g, key: device.key }))
    else {
      await setSession(db, done.token, device)
      if (before && done.how !== 'kept') waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
    }
    return goTo(backTo(ticket.request, done.how))
  } catch (e) { if (!(e instanceof AppError)) explain(e); return goTo(backTo(ticket.request, howItFailed(e))) }
}, backWith)
