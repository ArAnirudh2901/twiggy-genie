import { goTo } from '@/server/google-steps'
import { open } from '@/server/http'
import { askToConnect } from '@/server/oauth'
import { explain } from '@/server/pipeline'

export const GET = open('loginNetwork', async ({ request, db }) => goTo(await askToConnect(db, new URL(request.url).searchParams)), e => { explain(e); return goTo('/connect?problem=busy') })
