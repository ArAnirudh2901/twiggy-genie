import { createHash } from 'node:crypto'
import { z } from 'zod'
import { normaliseAllergens } from '@/domain/allergens'
import { getRestaurant, menuOf } from '@/domain/catalog'
import { safeName } from '@/domain/sanitize'
import { DIETS } from '@/domain/types'
import { authenticate } from '@/server/auth'
import { addToCart, viewCart } from '@/server/commerce'
import type { Db } from '@/server/db/client'
import { AppError } from '@/server/errors'
import { open } from '@/server/http'
import { readJson } from '@/server/pipeline'

type Link = { token: string }
/** Each friend's browser makes a secret for itself. Only a hash of it is stored, and nobody else is ever shown it. */
const GUEST = 'x-twiggy-guest'
const guestOf = (r: Request, cartId: string) => { const id = z.uuid().safeParse(r.headers.get(GUEST)); return id.success ? createHash('sha256').update(`${cartId}:${id.data}`).digest('base64url').slice(0, 22) : null }
async function host(db: Db, { token }: Link) {
  const session = await authenticate(db, token, ['group'])
  const restaurant = session?.cart.restaurantId ? getRestaurant(session.cart.restaurantId) : undefined
  if (!session || !restaurant) throw new AppError('NOT_FOUND', 'This group order has closed. Ask your friend for a new link.')
  return { db, session, restaurant }
}
/** Guests see the menu and who added what. They never see the host's address, email, budget or allergies. */
const view = ({ session, restaurant }: Awaited<ReturnType<typeof host>>, me: string | null) => ({
  host: session.user.name === 'Guest' ? 'Your friend' : safeName(session.user.name.split(' ')[0] ?? '', 'Your friend'), restaurant: { id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine },
  items: viewCart(session).items.map((i, at) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, added_by: i.added_by, mine: !!me && session.cart.items[at]?.by?.id === me })),
  menu: menuOf(restaurant.id).map(d => ({ id: d.id, name: d.name, price: d.price, veg_type: d.vegType, jain: d.jainFriendly, spice_level: d.spiceLevel, allergens: d.allergens })),
})
export const GET = open<Link>('visitor', async ({ request, db, params }) => { const h = await host(db, params); return Response.json(view(h, guestOf(request, h.session.cart.id)), { headers: { 'Cache-Control': 'no-store' } }) })
const body = z.object({ dish_id: z.string().max(20), quantity: z.number().int().min(0).max(5), name: z.string().min(1).max(40), diet: z.enum(DIETS), allergens: z.array(z.string().max(40)).max(10) })
export const POST = open<Link>('visitor', async ({ request, db, params }) => {
    const g = await readJson(request, body), h = await host(db, params), id = guestOf(request, h.session.cart.id)
    if (!id) throw new AppError('INVALID_INPUT', 'Reload this page to join the order.')
    const dish = menuOf(h.restaurant.id).find(d => d.id === g.dish_id)
    if (!dish) throw new AppError('NOT_FOUND', 'That dish is not on this menu.')
    try { h.session.cart = await addToCart(h.db, h.session, { dishId: dish.id, quantity: g.quantity, mode: 'set', by: { id, name: safeName(g.name), diet: g.diet, allergens: normaliseAllergens(g.allergens) } }) } catch (e) {
      // Say that it clashes without revealing whose allergy it is.
      if (e instanceof AppError && e.code === 'ALLERGEN' && !normaliseAllergens(g.allergens).some(a => dish.allergens.includes(a))) throw new AppError('ALLERGEN', `${dish.name} can't go in this shared order. Pick another dish.`)
      throw e
    }
    return Response.json(view(h, id))
})
