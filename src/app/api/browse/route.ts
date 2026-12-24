import { kitchenFits, kitchenOf, menuOf, openKitchens, restaurantsIn } from '@/domain/catalog'
import { distanceKm, travelMinutes } from '@/domain/geo'
import { bundleFor, bundlePrice } from '@/domain/offers'
import { violations } from '@/domain/policy'
import { rulesFor } from '@/server/commerce'
import { signedIn } from '@/server/http'

/** Every open kitchen that delivers here, with only the dishes this person may order. */
export const GET = signedIn('read', async ({ session }) => {
    const { user } = session, rules = rulesFor(user, session.cart)
    let hidden = 0
    const kitchens = restaurantsIn(user.city).filter(r => r.isOpen && kitchenFits(r.id, rules.kitchen)).map(r => {
      const travel = travelMinutes(r, user), menu = menuOf(r.id), ok = menu.filter(d => !violations(d, rules).length)
      // The dataset lists some dishes twice. Nobody can tell the copies apart, so one is shown.
      const once = new Map(ok.toSorted((a, b) => a.rating - b.rating).map(d => [[d.name, d.price, d.spiceLevel, d.prepMinutes].join('|'), d]))
      hidden += menu.length - ok.length
      return {
        id: r.id, name: r.name, cuisine: r.cuisine, rating: r.rating, km: Math.round(distanceKm(r, user) * 10) / 10, kitchen: kitchenOf(r.id), offer: bundleFor(r.id).title,
        dishes: [...once.values()].sort((a, b) => b.rating - a.rating || a.price - b.price).map(d => ({ id: d.id, name: d.name, price: d.price, veg_type: d.vegType, spice: d.spiceLevel, eta: d.prepMinutes + travel, rating: d.rating, course: d.course, light: d.light, bundle: bundlePrice(d) })),
      }
    }).filter(k => k.dishes.length).sort((a, b) => b.rating - a.rating || a.km - b.km)
    return Response.json({ kitchens, hidden, no_meat: openKitchens(user.city, 'no_meat'), pure_veg: openKitchens(user.city, 'pure_veg') }, { headers: { 'Cache-Control': 'no-store' } })
})
