import { keepGuest, signUp, signUpInput } from '@/server/auth'
import { enter, guestHere, open } from '@/server/http'
import { readJson } from '@/server/pipeline'

/** Someone who already orders as a guest keeps that account, with everything in it. */
export const POST = open('account', async ({ request, db }) => {
  const input = await readJson(request, signUpInput), guest = await guestHere(db)
  return enter(db, (await (guest ? keepGuest(db, guest.id, input) : signUp(db, input))).token, 201)
})
