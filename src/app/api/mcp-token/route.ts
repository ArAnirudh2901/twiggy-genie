import { issueToken, revokeKind } from '@/server/auth'
import { signedIn } from '@/server/http'

/** Makes a personal token for Claude, Cursor or any MCP client. Making a new one switches the old one off. */
export const POST = signedIn('mcpToken', async ({ db, session }) => {
  await revokeKind(db, session.user.id, 'mcp')
  return Response.json({ token: await issueToken(db, session.user.id, 'mcp') }, { headers: { 'Cache-Control': 'no-store' } })
})
