import { waitUntil } from '@vercel/functions'
import { z } from 'zod'
import { deleteAccount, profileInput, updateProfile } from '@/server/auth'
import { sweepNowAndThen } from '@/server/chats'
import { chatFrom, clearSession, signedIn } from '@/server/http'
import { spend } from '@/server/limits'
import { log } from '@/server/log'
import { readJson } from '@/server/pipeline'
import { settleReferrals } from '@/server/referrals'
import { resume, screen } from '@/server/screen'

/** Everything the app needs to draw one chat. Without a chat in the header it picks up the last one, or starts one. */
export const GET = signedIn('read', async ({ request, db, session }) => {
  const id = chatFrom(request.headers)
  waitUntil(Promise.all([sweepNowAndThen(db), settleReferrals(db, session.user.id).catch(e => log('warn', 'coupon not made', {}, e))]))
  return Response.json(await (id ? screen(db, session, id) : resume(db, session)), { headers: { 'Cache-Control': 'no-store' } })
})
export const PUT = signedIn('write', async ({ request, db, session }) => {
  await updateProfile(db, session.user.id, await readJson(request, profileInput))
  return Response.json({ ok: true })
})
const goodbye = z.object({ password: z.string().max(200).optional() })
/** Deletes the account and everything in it. Guesses at the password count as login tries. */
export const DELETE = signedIn('write', async ({ request, db, session }) => {
  const { password } = await readJson(request, goodbye)
  if (session.user.passwordHash) await spend(db, 'login', session.user.id)
  await deleteAccount(db, session.user, password)
  await clearSession()
  return Response.json({ ok: true })
})
