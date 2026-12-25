import { z } from 'zod'
import { AppError } from '@/server/errors'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'
import { invite, join } from '@/server/referrals'

export const GET = signedIn('read', async ({ db, session: { user } }) => {
  if (!user.email) throw new AppError('INVALID_INPUT', 'Sign up first, so your coupons are kept for you.')
  return Response.json(await invite(db, user), { headers: { 'Cache-Control': 'no-store' } })
})
export const POST = signedIn('referral', async ({ request, db, session }) => Response.json(await join(db, session.user, (await readJson(request, z.object({ code: z.string().max(40) }))).code)))
