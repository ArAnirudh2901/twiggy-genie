import { resourceMeta } from '@/server/oauth'
import { document, preflight } from '@/server/oauth-http'

export const GET = document(resourceMeta), OPTIONS = preflight
