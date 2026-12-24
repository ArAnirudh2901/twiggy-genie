import { MAX_SECONDS, RATE } from '@/domain/wav'
import { transcribe } from '@/server/agent/voice'
import { signedIn } from '@/server/http'
import { network, spend } from '@/server/limits'
import { readBody } from '@/server/pipeline'

export const maxDuration = 30
const MAX_BYTES = 44 + MAX_SECONDS * RATE * 2

export const POST = signedIn('voice', async ({ request, db }) => {
  const sound = await readBody(request, MAX_BYTES)
  await spend(db, 'aiNetwork', network(request))
  return Response.json({ text: await transcribe(sound) }, { headers: { 'Cache-Control': 'no-store' } })
})
