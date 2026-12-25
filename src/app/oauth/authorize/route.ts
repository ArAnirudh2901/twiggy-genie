import { goTo } from '@/server/google-steps'
import { open } from '@/server/http'
import { askToConnect } from '@/server/oauth'
import { explain } from '@/server/pipeline'

/** An app sends the person's browser here. Nothing is given away yet: the next page asks the person. */
export const GET = open('loginNetwork', async ({ request, db }) => goTo(await askToConnect(db, new URL(request.url).searchParams)), e => { explain(e); return goTo('/connect?problem=busy') })
