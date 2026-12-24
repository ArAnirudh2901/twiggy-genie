import { setTaste, tasteInput } from '@/server/account'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const PUT = signedIn('write', async ({ request, db, session }) => Response.json(await setTaste(db, session.user, await readJson(request, tasteInput))))
