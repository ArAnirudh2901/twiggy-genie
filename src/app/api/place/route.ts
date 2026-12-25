import { z } from 'zod'
import { CITIES } from '@/domain/types'
import { forgetPlace, placeInput, placeOf, setPlace } from '@/server/auth'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

const old = z.object({ address: z.string().max(200), city: z.enum(CITIES) })
/** Where the food goes from now on. Only a person on our own page can call this. */
export const PUT = signedIn('write', async ({ request, db, session }) => { await setPlace(db, session.user.id, placeOf(await readJson(request, placeInput))); return Response.json({ ok: true }) })
export const DELETE = signedIn('write', async ({ request, db, session }) => { await forgetPlace(db, session.user.id, await readJson(request, old)); return Response.json({ ok: true }) })
