import { logOutOthers } from '@/server/auth'
import { signedIn } from '@/server/http'

export const DELETE = signedIn('write', async ({ db, session, token }) => { await logOutOthers(db, session.user.id, token); return Response.json({ ok: true }) })
