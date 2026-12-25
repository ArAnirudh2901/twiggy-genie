import { evalProfile, signUpGoogle } from '@/server/auth'
import { deviceOf } from '@/server/device'
import { AppError } from '@/server/errors'
import { unseal } from '@/server/google'
import { PENDING, take } from '@/server/google-steps'
import { enter, open } from '@/server/http'
import { readJson } from '@/server/pipeline'

/** The last step for someone new: their food rules, and the account exists. */
export const POST = open('account', async ({ request, db }) => {
  const device = deviceOf(request), rules = await readJson(request, evalProfile), g = unseal('pending', await take(PENDING))
  if (!g || g.key !== device.key) throw new AppError('BAD_LOGIN', 'That took too long. Continue with Google again.')
  return enter(db, (await signUpGoogle(db, g, rules)).token, device, 201)
})
