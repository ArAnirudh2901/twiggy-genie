import { approvalInput, decideApproval } from '@/server/approvals'
import { deviceLabel } from '@/server/device'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

/** The person's answer to an order or a cancellation that an app asked for. Apps have no way to call this. */
export const POST = signedIn('write', async ({ request, db, session }) => Response.json({ ok: true, order: await decideApproval(db, session.user, await readJson(request, approvalInput), deviceLabel(request.headers.get('user-agent'))) }))
