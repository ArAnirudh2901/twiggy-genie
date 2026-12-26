import { issueToken, revokeKind } from '@/server/auth'
import { members } from '@/server/http'

export const POST = members('mcpToken', async ({ db, session }) => {
  await revokeKind(db, session.user.id, 'mcp')
  return Response.json({ token: await issueToken(db, session.user.id, 'mcp') }, { headers: { 'Cache-Control': 'no-store' } })
})
