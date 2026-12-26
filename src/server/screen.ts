import { openApproval } from './approvals'
import { isGuest, type Session } from './auth'
import { eq } from 'drizzle-orm'
import { getDish, getRestaurant, twinsOf } from '@/domain/catalog'
import type { OptionCard } from '@/domain/events'
import type { Line } from './agent/context'
import { card } from './agent/tools'
import { ideas } from './agent/quick'
import { listChats, recentChat, startChat, type OpenChat } from './chats'
import { eaterFor, mayOrder, ownOrder, recentOrders, rideTo, savedSoFar, viewCart } from './commerce'
import { together, type Db } from './db/client'
import { conversations } from './db/schema'
import { getPlan, indiaDay } from './plan'
import { openChange } from './profile'

const NOTHING = Promise.resolve([])
export async function screen(db: Db, session: Session, id: string, now = new Date()) {
  const { user, cart } = session, guest = isGuest(user)
  const [orders, [talk], chats, saved, plan, [own], change, approval] = await together(db, one => Promise.all([guest ? NOTHING : recentOrders(one, session, 10, now), one.select({ state: conversations.state }).from(conversations).where(eq(conversations.id, id)), guest ? NOTHING : listChats(one, session), savedSoFar(one, user.id), guest ? NOTHING : getPlan(one, session, now), ownOrder(one, session, now), openChange(one, user.id, now), openApproval(one, user, now)]))
  const s = (talk?.state ?? {}) as { history?: Line[]; pending?: { kind: string; step?: number } | null; options?: OptionCard[]; shown?: boolean }
  const again = (id: string) => { const d = getDish(id)!; return card(id, d.prepMinutes + rideTo(user, getRestaurant(d.restaurantId)!))! }
  return {
    user: { name: user.name, email: user.email, by_google: !!user.googleId, diet: user.diet, allergens: user.allergens, city: user.city, address: user.address, lat: user.lat, lng: user.lng, pinned: user.pinned, recipient: user.recipient, places: user.places, budget: user.budget, kitchen: user.kitchen, loved: user.loved.flatMap(twinsOf), disliked: user.disliked.flatMap(twinsOf) }, cart: viewCart(session), orders, stats: { orders: session.orders, saved }, plan, change, approval, today: indiaDay(now), chats,
    chat: { id, incognito: cart.incognito, order_id: own?.order_id ?? null, history: (s.history ?? []).map(({ role, text, dishes, invoices }) => ({ role, text, invoices, options: dishes?.filter(d => mayOrder(user, cart, d)).map(again) })), waiting: s.pending?.kind ?? null, ask: s.pending?.step ?? 1, options: s.shown ? (s.options ?? []) : [] }, ideas: ideas(eaterFor(user, cart), now),
  }
}
export const screenOf = (db: Db, session: Session, { id, cart }: OpenChat) => screen(db, { ...session, cart, orders: cart.incognito ? 0 : session.orders, coupon: session.coupon && !cart.incognito }, id)
export const resume = async (db: Db, session: Session) => screenOf(db, session, (isGuest(session.user) ? undefined : await recentChat(db, session.user.id)) ?? (await startChat(db, session.user.id)))
