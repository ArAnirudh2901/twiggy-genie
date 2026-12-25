import { z } from 'zod'
import { AppError } from '@/server/errors'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'
import { invite, join } from '@/server/referrals'

/** The person's own code and coupons. A guest could never come back for a coupon, so they need an account first. */
export const GET = signedIn('read', async ({ db, session: { user } }) => {
  if (!user.email) throw new AppError('INVALID_INPUT', 'Sign up first, so your coupons are kept for you.')
  return Response.json(await invite(db, user), { headers: { 'Cache-Control': 'no-store' } })
})
/** Someone new says who invited them. The limit is tight, so codes cannot be guessed. */
export const POST = signedIn('referral', async ({ request, db, session }) => Response.json(await join(db, session.user, (await readJson(request, z.object({ code: z.string().max(40) }))).code)))
