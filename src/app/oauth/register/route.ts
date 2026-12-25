import { OAuthError, register } from '@/server/oauth'
import { forApps, plain, preflight } from '@/server/oauth-http'

const read = (body: string): unknown => { try { return JSON.parse(body) } catch { throw new OAuthError('invalid_client_metadata', 'The body is not valid JSON.') } }
export const POST = forApps('oauth', async (_, body) => plain(register(read(body)), 201)), OPTIONS = preflight
