import { waitUntil } from '@vercel/functions'
import { logIn, logInInput, revokeToken } from '@/server/auth'
import { deviceOf } from '@/server/device'
import { bringChat } from '@/server/chats'
import { cookieToken, enter, guestHere, open } from '@/server/http'
import { emailKey, spend } from '@/server/limits'
import { log } from '@/server/log'
import { readJson } from '@/server/pipeline'

export const POST = open('loginNetwork', async ({ request, db, net }) => {
  const device = deviceOf(request), input = await readJson(request, logInInput), email = emailKey(input.email)
  await Promise.all([spend(db, 'login', `${email}@${net}`), spend(db, 'loginEmail', email)])
  const { userId, token } = await logIn(db, input), before = await cookieToken(), guest = await guestHere(db, device.key), brought = !!guest && (await bringChat(db, guest.id, userId).catch(e => { log('error', 'guest chat not moved', {}, e); return false }))
  if (before) waitUntil(revokeToken(db, before).catch(e => log('warn', 'old login not ended', {}, e)))
  return enter(db, token, device, 200, { brought })
})
