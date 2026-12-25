import { unseal } from '@/server/google'
import { backTo, backWith, goTo } from '@/server/google-steps'
import { open } from '@/server/http'

/**
 * Step two: Google sends the browser back with a one-time code, or with an error if the person said no. A browser that follows a link cannot
 * prove which one it is, so nobody is logged in here. The page gets the code after the #, which is never sent to a server, and finishes with a signed call.
 */
export const GET = open('visitor', async ({ request }) => {
  // Time is checked at the end. A late ticket still says which app is waiting.
  const q = new URL(request.url).searchParams, state = q.get('state') ?? '', ticket = unseal('ticket', state, 0), code = q.get('code')
  if (q.has('error') || (ticket && !code)) return goTo(backTo(ticket?.request ?? null, 'cancelled'))
  if (!ticket || !code) return goTo(backTo(null, 'expired'))
  return goTo(`${backTo(ticket.request, 'finish')}#${new URLSearchParams({ code, state })}`)
}, backWith)
