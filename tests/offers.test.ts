import { describe, expect, test } from 'bun:test'
import * as fc from 'fast-check'
import { kitchenFits, menuOf, restaurants } from '@/domain/catalog'
import { bill, bundleFor, bundlePrice, offersFor, smartAdds, subtotalOf, withCode, type Line } from '@/domain/offers'
import { search } from '@/domain/search'
import { CITIES, KITCHENS } from '@/domain/types'
import { readUtterance } from '@/domain/utterance'

const no = { fifth: false }
const kitchen = fc.constantFrom(...restaurants.map(r => r.id))
const cart = kitchen.chain(id => fc.tuple(fc.constant(id), fc.uniqueArray(fc.record({ dish: fc.constantFrom(...menuOf(id)), qty: fc.integer({ min: 1, max: 20 }) }), { minLength: 1, maxLength: 8, selector: l => l.dish.id }), fc.record({ fifth: fc.boolean() })))
const sweetKitchen = restaurants.find(r => bundleFor(r.id).code === '3FOR2')!, sweet = menuOf(sweetKitchen.id).find(d => ['snack', 'dessert'].includes(d.course))!

describe('offers', () => {
  test('three snacks cost the same as two, and the label matches the bill', () => {
    const three: Line[] = [{ dish: sweet, qty: 3 }], deal = bundlePrice(sweet)!
    expect(deal).toMatchObject({ count: 3, pay: sweet.price * 2, instead: sweet.price * 3 })
    expect(bill(sweetKitchen.id, three, no).to_pay).toBeLessThanOrEqual(deal.pay)
  })
  test('the cheapest of each group is the free one', () => {
    const r = restaurants.find(r => { const s = menuOf(r.id).filter(d => ['snack', 'dessert'].includes(d.course)); return new Set(s.map(d => d.price)).size >= 2 && s.length >= 3 })!
    const s = menuOf(r.id).filter(d => ['snack', 'dessert'].includes(d.course)).slice(0, 3)
    expect(withCode(r.id, s.map(dish => ({ dish, qty: 1 })), '3for2', no)?.saves).toBe(Math.min(...s.map(d => d.price)))
  })
  test('coupons start exactly at their minimum', () => {
    const at = (price: number) => [{ dish: { ...menuOf('R001')[0]!, course: 'side' as const, price }, qty: 1 }]
    expect([298, 299, 600, 998, 999].map(p => bill('R001', at(p), no).best?.saves ?? 0)).toEqual([0, 29, 60, 60, 150])
    expect([bill('R001', at(199), { fifth: true }).best?.code, bill('R001', at(198), { fifth: true }).best]).toEqual(['FIFTH75', null])
  })
  test('an unknown, unearned or unmet code gives nothing', () => { for (const c of ['FREE100', '', 'FAMILY150', 'FIFTH75', '__proto__']) expect(withCode(sweetKitchen.id, [{ dish: sweet, qty: 1 }], c, no)).toBeNull() })
  test('a bill is a whole number, above zero, never above the list price, and uses the best offer', () => {
    fc.assert(fc.property(cart, ([id, lines, ctx]) => {
      const b = bill(id, lines, ctx), sub = subtotalOf(lines)
      expect(Number.isInteger(b.to_pay) && b.to_pay > 0 && b.to_pay <= sub && b.subtotal === sub).toBe(true)
      for (const o of offersFor(id, ctx)) expect(sub - (withCode(id, lines, o.code, ctx)?.saves ?? 0)).toBeGreaterThanOrEqual(b.to_pay)
    }), { numRuns: 400 })
  })
  test('a suggested extra costs exactly what it says, respects the rules and the limit', () => {
    fc.assert(fc.property(cart, fc.option(fc.integer({ min: 100, max: 5000 }), { nil: null }), ([id, lines, ctx], max) => {
      const now = bill(id, lines, ctx).to_pay
      for (const s of smartAdds(id, lines, ctx, d => d.vegType === 'veg', max)) {
        const dish = menuOf(id).find(d => d.id === s.dish_id)!, had = lines.find(l => l.dish.id === dish.id)
        const pay = bill(id, had ? lines.map(l => (l === had ? { dish, qty: l.qty + s.quantity } : l)) : [...lines, { dish, qty: s.quantity }], ctx).to_pay
        expect([dish.vegType, pay - now, s.extra <= s.worth * 0.6, max === null || pay <= max]).toEqual(['veg', s.extra, true, true])
      }
    }), { numRuns: 300 })
  })
})
describe('kitchen choice', () => {
  test('is read from the words people use', () => {
    const k = (t: string) => readUtterance(t).kitchen
    for (const t of ['pure veg restaurants only', 'dosa from a pure veg hotel', 'only veg restaurants please', 'veg restaurants only']) expect(k(t)).toBe('pure_veg')
    for (const t of ['only kitchens with no meat', 'a meat-free kitchen']) expect(k(t)).toBe('no_meat')
    expect([k('vegetarian dishes from any kitchen'), k('non-veg restaurants only'), k('pure veg thali'), k('veg biryani')]).toEqual(['any', undefined, undefined, undefined])
  })
  test('search never returns a kitchen that does not qualify, even when nothing is left', () => {
    for (const city of CITIES) for (const kitchen of KITCHENS) { const r = search({ diet: 'nonveg', allergens: [], city, location: { lat: 0, lng: 0 }, kitchen }, { query: 'paneer', limit: 10 }); expect(r.hits.every(h => kitchenFits(h.restaurant.id, kitchen))).toBe(true); if (kitchen === 'pure_veg') expect(r.hidden.kitchen).toBeGreaterThan(0) }
  })
})
