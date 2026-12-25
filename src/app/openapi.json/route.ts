import { document, preflight } from '@/server/oauth-http'
import { openapi } from '@/server/openapi'

export const GET = document(openapi), OPTIONS = preflight
