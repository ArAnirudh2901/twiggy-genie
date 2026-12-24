import { createHash, timingSafeEqual } from 'node:crypto'
import { AppError } from '@/server/errors'
import { open } from '@/server/http'
import { log } from '@/server/log'
import { sweep } from '@/server/sweep'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
/** The nightly clean-up. Vercel sends CRON_SECRET with the call, and without that secret nobody can start it. */
export const GET = open('visitor', async ({ request, db }) => {
  const secret = process.env.CRON_SECRET
  if (!secret || !same(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) { log('warn', 'clean-up refused', { secret_set: !!secret }); throw new AppError('UNAUTHORISED', 'Only the scheduler can start this.') }
  const removed = await sweep(db)
  log('info', 'clean-up done', removed)
  return Response.json({ ok: true, removed }, { headers: { 'Cache-Control': 'no-store' } })
})
