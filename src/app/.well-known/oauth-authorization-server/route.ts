import { serverMeta } from '@/server/oauth'
import { document, preflight } from '@/server/oauth-http'

export const GET = document(serverMeta), OPTIONS = preflight
