import { approvalInput, decideApproval } from '@/server/approvals'
import { deviceLabel } from '@/server/device'
import { signedIn } from '@/server/http'
import { readJson } from '@/server/pipeline'

export const POST = signedIn('write', async ({ request, db, session }) => Response.json({ ok: true, order: await decideApproval(db, session.user, await readJson(request, approvalInput), deviceLabel(request.headers.get('user-agent'))) }))
