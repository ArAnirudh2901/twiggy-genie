import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import { enterGoogle, revokeToken } from '@/server/auth'
import { bringChat } from '@/server/chats'
import { deviceOf } from '@/server/device'
import { AppError } from '@/server/errors'
import { googleUser, seal, unseal } from '@/server/google'
import { hold, howItFailed, PENDING } from '@/server/google-steps'
import { cookieToken, guestHere, open, originOf, setSession } from '@/server/http'
import { log } from '@/server/log'
import { explain, readJson } from '@/server/pipeline'

const input = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(6000) })
const say = (how: string, brought = false) => Response.json({ how, brought }, { headers: { 'Cache-Control': 'no-store' } })
export const POST = open('loginNetwork', async ({ request, db }) => {
  const device = deviceOf(request), { code, state } = await readJson(request, input), ticket = unseal('ticket', state)
  if (ticket?.key !== device.key) { log('warn', 'google login refused', { why: ticket ? 'another browser' : 'late or changed' }); return say('expired') }
  let brought = false
  try {
    const g = await googleUser(originOf(request), code, ticket), before = await cookieToken(), guest = await guestHere(db, device.key), done = await enterGoogle(db, g, guest)
    if (done.how === 'new') await hold(PENDING, seal('pending', { ...g, key: device.key }))
    else {
      if (guest && done.how !== 'kept') brought = await bringChat(db, guest.id, done.userId).catch(e => { log('error', 'guest chat not moved', {}, e); return false })
      await setSession(db, done.token, device)
      if (before && done.how !== 'kept') waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
    }
    return say(done.how, brought)
  } catch (e) { if (!(e instanceof AppError)) explain(e); return say(howItFailed(e)) }
})
