import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import { enterGoogle, revokeToken } from '@/server/auth'
import { deviceOf } from '@/server/device'
import { AppError } from '@/server/errors'
import { googleUser, seal, unseal } from '@/server/google'
import { hold, howItFailed, PENDING } from '@/server/google-steps'
import { cookieToken, guestHere, open, originOf, setSession } from '@/server/http'
import { log } from '@/server/log'
import { explain, readJson } from '@/server/pipeline'

const input = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(6000) })
const say = (how: string) => Response.json({ how }, { headers: { 'Cache-Control': 'no-store' } })
/** Step three: the page brings back what Google gave it, signed. Only the browser that left for Google gets in, so a copied link opens nothing and nobody can be logged in to a stranger's account. */
export const POST = open('loginNetwork', async ({ request, db }) => {
  const device = deviceOf(request), { code, state } = await readJson(request, input), ticket = unseal('ticket', state)
  if (ticket?.key !== device.key) { log('warn', 'google login refused', { why: ticket ? 'another browser' : 'late or changed' }); return say('expired') }
  try {
    const g = await googleUser(originOf(request), code, ticket), before = await cookieToken(), done = await enterGoogle(db, g, await guestHere(db, device.key), ticket.keep)
    if (done.how === 'new') await hold(PENDING, seal('pending', { ...g, key: device.key }))
    else {
      await setSession(db, done.token, device)
      if (before && done.how !== 'kept') waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
    }
    return say(done.how)
  } catch (e) { if (!(e instanceof AppError)) explain(e); return say(howItFailed(e)) }
})
