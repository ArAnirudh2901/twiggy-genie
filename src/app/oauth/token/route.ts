import { couldBeClient, OAuthError, sameResource, swapCode, swapRefresh } from '@/server/oauth'
import { formOf, forApps, plain, preflight } from '@/server/oauth-http'

export const POST = forApps('oauth', async (db, body, request) => {
  const form = formOf(body, request), need = (name: string) => { const v = form(name); if (!v) throw new OAuthError('invalid_request', `${name} is missing.`); return v }
  const type = need('grant_type'), clientId = need('client_id'), resource = form('resource')
  if (!couldBeClient(clientId)) throw new OAuthError('invalid_client', 'This app is not registered. Register it again.')
  if (resource && !sameResource(resource)) throw new OAuthError('invalid_target', 'That is not a resource of this server.')
  if (type === 'authorization_code') return plain(await swapCode(db, { code: need('code'), clientId, verifier: need('code_verifier'), redirectUri: form('redirect_uri') }))
  if (type === 'refresh_token') return plain(await swapRefresh(db, { token: need('refresh_token'), clientId }))
  throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
}), OPTIONS = preflight
