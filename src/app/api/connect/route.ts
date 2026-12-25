import { z } from 'zod'
import { AppError } from '@/server/errors'
import { signedIn } from '@/server/http'
import { decide, readRequest } from '@/server/oauth'
import { readJson } from '@/server/pipeline'

const id = z.string().regex(/^[\w-]{43}$/)
const answer = z.object({ request: id, allow: z.boolean() })
/** Who wants to be connected, and to whose account. */
export const GET = signedIn('read', async ({ request, db, session: { user } }) => Response.json({ app: await readRequest(db, new URL(request.url).searchParams.get('request') ?? ''), user: { name: user.name, email: user.email } }, { headers: { 'Cache-Control': 'no-store' } }))
/** Only a real account can be connected, because nobody could ever get back into a guest's. */
export const POST = signedIn('write', async ({ request, db, session: { user } }) => {
  const { request: which, allow } = await readJson(request, answer)
  if (allow && !user.email) throw new AppError('UNAUTHORISED', 'Log in with an account first.')
  return Response.json({ url: await decide(db, user.id, which, allow) }, { headers: { 'Cache-Control': 'no-store' } })
})
