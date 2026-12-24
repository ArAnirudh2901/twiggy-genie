import { issueToken, revokeKind } from '@/server/auth'
import { AppError } from '@/server/errors'
import { signedIn } from '@/server/http'

export const POST = signedIn('shareLink', async ({ db, session }) => {
  if (!session.cart.restaurantId) throw new AppError('CART_EMPTY', 'Add one dish first, so friends know which restaurant you are ordering from.')
  await revokeKind(db, session.user.id, 'group', session.cart.id)
  return Response.json({ path: `/join/${await issueToken(db, session.user.id, 'group', undefined, session.cart.id)}` })
})
export const DELETE = signedIn('write', async ({ db, session }) => { await revokeKind(db, session.user.id, 'group', session.cart.id); return Response.json({ ok: true }) })
