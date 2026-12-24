import { waitUntil } from '@vercel/functions'
import { eq } from 'drizzle-orm'
import { profileInput, updateProfile } from '@/server/auth'
import { ideas } from '@/server/agent/quick'
import { listChats, openChat, recentChat, sweepIncognito } from '@/server/chats'
import { ownOrder, recentOrders, rulesFor, savedSoFar, viewCart } from '@/server/commerce'
import { getPlan, indiaDay } from '@/server/plan'
import { conversations } from '@/server/db/schema'
import { chatFrom, requireSession, signedIn } from '@/server/http'
import { log } from '@/server/log'
import { readJson } from '@/server/pipeline'

/** Everything the app needs to draw one chat. Without a chat in the header it picks up the last one, or starts one. */
export const GET = signedIn('read', async ({ request, db, session: main }) => {
    const now = new Date(), named = chatFrom(request.headers), id = named ?? (await recentChat(db, main.user.id, now)) ?? (await openChat(db, main.user.id))
    const { session } = named ? { session: main } : await requireSession(id), { user, cart } = session
    waitUntil(sweepIncognito(db, now).catch(e => log('error', 'incognito sweep failed', {}, e)))
    const [orders, [talk], chats, saved, plan, [own]] = await Promise.all([recentOrders(db, session, 10, now), db.select().from(conversations).where(eq(conversations.id, id)), listChats(db, session), savedSoFar(db, user.id), getPlan(db, session, now), ownOrder(db, session, now)])
    const s = (talk?.state ?? {}) as { history?: unknown[]; pending?: { kind: string; step?: number } | null }
    return Response.json({
      user: { name: user.name, email: user.email, diet: user.diet, allergens: user.allergens, city: user.city, address: user.address, lat: user.lat, lng: user.lng, budget: user.budget, kitchen: user.kitchen }, cart: viewCart(session), orders, stats: { orders: session.orders, saved }, plan, today: indiaDay(now), chats,
      chat: { id, incognito: cart.incognito, order_id: own?.order_id ?? null, history: s.history ?? [], waiting: s.pending?.kind ?? null, ask: s.pending?.step ?? 1 }, ideas: ideas({ ...rulesFor(user, cart), city: user.city, location: user }, now),
    }, { headers: { 'Cache-Control': 'no-store' } })
})
export const PUT = signedIn('write', async ({ request, db, session }) => {
  await updateProfile(db, session.user.id, await readJson(request, profileInput))
  return Response.json({ ok: true })
})
