import { unseal } from '@/server/google'
import { backTo, backWith, goTo } from '@/server/google-steps'
import { open } from '@/server/http'

export const GET = open('visitor', async ({ request }) => {
  const q = new URL(request.url).searchParams, state = q.get('state') ?? '', ticket = unseal('ticket', state, 0), code = q.get('code')
  if (q.has('error') || (ticket && !code)) return goTo(backTo(ticket?.request ?? null, 'cancelled'))
  if (!ticket || !code) return goTo(backTo(null, 'expired'))
  return goTo(`${backTo(ticket.request, 'finish')}#${new URLSearchParams({ code, state })}`)
}, backWith)
