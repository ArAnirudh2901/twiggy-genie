import { revoke } from '@/server/oauth'
import { formOf, forApps, plain, preflight } from '@/server/oauth-http'

export const POST = forApps('oauth', async (db, body, request) => {
  const form = formOf(body, request), token = form('token'), clientId = form('client_id')
  if (token && clientId) await revoke(db, token, clientId)
  return plain({})
}), OPTIONS = preflight
