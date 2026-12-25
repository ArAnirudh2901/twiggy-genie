import { revokeToken } from '@/server/auth'
import { clearSession, cookieToken, open } from '@/server/http'

export const POST = open('visitor', async ({ db }) => {
  const token = await cookieToken()
  if (token) await revokeToken(db, token)
  await clearSession()
  return Response.json({ ok: true })
})
