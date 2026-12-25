import { deviceLabel } from '@/server/device'
import { signedIn } from '@/server/http'
import { changePasskeys, passkeyChange, passkeyPage } from '@/server/passkeys'
import { readJson } from '@/server/pipeline'

const page = async (...a: Parameters<typeof passkeyPage>) => Response.json(await passkeyPage(...a), { headers: { 'Cache-Control': 'no-store' } })
/** The person's passkeys and a fresh challenge. Apps have no way to call this. */
export const GET = signedIn('write', ({ db, session }) => page(db, session.user.id))
export const POST = signedIn('write', async ({ request, db, session }) => { await changePasskeys(db, session.user.id, await readJson(request, passkeyChange), deviceLabel(request.headers.get('user-agent'))); return page(db, session.user.id) })
