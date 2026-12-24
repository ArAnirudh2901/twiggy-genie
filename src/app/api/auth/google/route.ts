import { evalProfile, signUpGoogle } from '@/server/auth'
import { AppError } from '@/server/errors'
import { askGoogle, seal, unseal } from '@/server/google'
import { backWith, goTo, hold, PENDING, take, TICKET } from '@/server/google-steps'
import { enter, open, originOf } from '@/server/http'
import { readJson } from '@/server/pipeline'

/** Step one: off to Google. */
export const GET = open('visitor', async ({ request }) => {
  const { url, ticket } = askGoogle(originOf(request), new URL(request.url).searchParams.get('way') === 'keep')
  await hold(TICKET, seal('ticket', ticket))
  return goTo(url)
}, backWith)
/** The last step for someone new: their food rules, and the account exists. */
export const POST = open('account', async ({ request, db }) => {
  const rules = await readJson(request, evalProfile), g = unseal('pending', await take(PENDING))
  if (!g) throw new AppError('BAD_LOGIN', 'That took too long. Continue with Google again.')
  return enter(db, (await signUpGoogle(db, g, rules)).token, 201)
})
