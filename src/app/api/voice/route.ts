import { MAX_SECONDS, RATE } from '@/domain/wav'
import { transcribe } from '@/server/agent/voice'
import { AppError } from '@/server/errors'
import { signedIn } from '@/server/http'
import { mayUseAi, network } from '@/server/limits'
import { readBody } from '@/server/pipeline'

export const maxDuration = 30
const MAX_BYTES = 44 + MAX_SECONDS * RATE * 2

export const POST = signedIn('voice', async ({ request, db, session }) => {
  const sound = await readBody(request, MAX_BYTES)
  if (!(await mayUseAi(db, session.user, network(request)))) throw new AppError('BUSY', 'Too many people are talking to Genie right now. Type your order instead.')
  return Response.json({ text: await transcribe(sound) }, { headers: { 'Cache-Control': 'no-store' } })
})
