import { cookies } from 'next/headers'
import { revokeToken } from '@/server/auth'
import { COOKIE, open } from '@/server/http'

export const POST = open('visitor', async ({ db }) => {
  const jar = await cookies(), token = jar.get(COOKIE)?.value
  if (token) await revokeToken(db, token)
  jar.delete(COOKIE)
  return Response.json({ ok: true })
})
