import { waitUntil } from '@vercel/functions'
import { profileInput, updateProfile } from '@/server/auth'
import { sweepNowAndThen } from '@/server/chats'
import { chatFrom, signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'
import { resume, screen } from '@/server/screen'

/** Everything the app needs to draw one chat. Without a chat in the header it picks up the last one, or starts one. */
export const GET = signedIn('read', async ({ request, db, session }) => {
  const id = chatFrom(request.headers)
  waitUntil(sweepNowAndThen(db))
  return Response.json(await (id ? screen(db, session, id) : resume(db, session)), { headers: { 'Cache-Control': 'no-store' } })
})
export const PUT = signedIn('write', async ({ request, db, session }) => {
  await updateProfile(db, session.user.id, await readJson(request, profileInput))
  return Response.json({ ok: true })
})
