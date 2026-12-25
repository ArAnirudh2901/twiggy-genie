import { cookies } from 'next/headers'
import { AppError } from './errors'
import { HOLD_SECONDS } from './google'
import { explain } from './pipeline'

export const TICKET = 'twiggy_google', PENDING = 'twiggy_google_new'
const path = '/api/auth/google'
export const hold = async (name: string, value: string) => { (await cookies()).set(name, value, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path, maxAge: HOLD_SECONDS }) }
/** Reads what was held and removes it, so it works once per browser. */
export const take = async (name: string) => { const jar = await cookies(), v = jar.get(name)?.value; if (v) jar.delete({ name, path }); return v }
/** `Response.redirect` cannot be used, because its headers are locked and the pipeline adds some. */
export const goTo = (url: string) => new Response(null, { status: 303, headers: { Location: url, 'Cache-Control': 'no-store' } })
/** Back to the page that sent the person to Google: the app, or the question whether an app may be connected. */
export const backTo = (request: string | null, how: string) => (request ? `/connect?request=${request}&google=${how}` : `/genie?google=${how}`)
/** These are pages to a browser, so a failure goes back to the app as one word, which the app turns into a sentence. */
export const howItFailed = (e: unknown) => (e instanceof AppError && e.code === 'EMAIL_TAKEN' ? 'taken' : e instanceof AppError && e.code === 'RATE_LIMITED' ? 'busy' : 'failed')
export const backWith = (e: unknown) => { explain(e); return goTo(backTo(null, howItFailed(e))) }
