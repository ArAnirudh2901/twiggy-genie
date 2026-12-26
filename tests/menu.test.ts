import { beforeAll, describe, expect, test } from 'bun:test'
import { menuOf, restaurantsIn } from '@/domain/catalog'
import { SHELVES } from '@/domain/shelves'
import { CITIES } from '@/domain/types'
import { forPerson } from '@/domain/notes'
import { SECOND_CONFIRM_ABOVE } from '@/domain/policy'
import { generateStaticParams } from '@/app/api/menu/[city]/route'
import manifest from '@/app/manifest'
import { PATH, viewAt } from '@/ui/Tabs'
import { call, first, kitchen, person, rest, second, visitor, type Person } from './browser'

const menu = async (city: string) => { const r = await call({ path: 'api/menu/[city]', key: null, url: `/api/menu/${city}`, params: { city } }); return r }

describe('the menu for visitors', () => {
  test('is there for every city, with open kitchens only and nothing about a person', async () => {
    expect(generateStaticParams().map(p => p.city)).toEqual([...CITIES])
    for (const city of CITIES) {
      const { status, json, text } = await menu(city), open = restaurantsIn(city).filter(r => r.isOpen).map(r => r.id)
      expect([status, json.city, json.hidden]).toEqual([200, city, 0])
      expect(json.kitchens.map((k: any) => k.id).sort()).toEqual(open.sort())
      for (const k of json.kitchens) for (const d of k.dishes) expect(menuOf(k.id).some(x => x.id === d.id && x.price === d.price && x.name === d.name)).toBe(true)
      expect(text).not.toMatch(/ignore (?:all|previous)|user_id|address|email/i)
    }
  })
  test('a city Twiggy does not serve is not found', async () => { for (const city of ['Paris', 'bengaluru', '', '__proto__']) expect((await menu(city)).status).toBe(404) })
  test('every dish has a shelf, and a shelf that is missing here names the cities that have it', async () => {
    const names = new Set(CITIES.flatMap(c => restaurantsIn(c).flatMap(r => menuOf(r.id).map(d => d.name))))
    expect([...names].filter(n => !SHELVES.some(s => s.has.test(n)))).toEqual([])
    const all = Object.fromEntries(await Promise.all(CITIES.map(async c => [c, (await menu(c)).json])))
    for (const city of CITIES) for (const s of SHELVES) {
      const here = (c: string) => all[c].kitchens.some((k: any) => k.dishes.some((d: any) => s.has.test(d.name)))
      expect([city, s.name, all[city].elsewhere[s.name]]).toEqual([city, s.name, here(city) ? undefined : CITIES.filter(here)] as any)
    }
  })
})

describe('the pages', () => {
  test('menu, chat and orders have an address each, and only those', () => {
    expect(PATH).toEqual({ menu: '/menu', chat: '/genie', orders: '/orders' })
    for (const [view, path] of Object.entries(PATH)) expect(viewAt(path)).toBe(view as any)
    for (const other of ['/', '/help', '//evil.test', 'https://evil.test/menu', null, undefined]) expect(viewAt(other as string)).toBeUndefined()
  })
  test('the site is Twiggy, and Genie is only its chatbot', () => { const m = manifest(); expect([m.name, m.short_name]).toEqual(['Twiggy', 'Twiggy']); expect(JSON.stringify(m)).not.toContain('Twiggy Genie') })
})

describe('ordering by hand', () => {
  let p: Person
  beforeAll(async () => { p = await person('Hand') })
  const put = (who: Person, dish_id: string, quantity: number, more = {}) => rest(who, 'POST', ['cart'], { dish_id, quantity, mode: 'set', ...more })
  const bill = async (who: Person) => (await rest(who, 'POST', ['orders', 'preview'], {})).json
  const place = (who: Person, confirmation_id: string) => rest(who, 'POST', ['orders'], { confirmation_id })

  test('the last number wins, zero takes the dish out, and a second kitchen asks first', async () => {
    for (const n of [1, 4, 2]) await put(p, first.id, n)
    expect((await rest(p, 'GET', ['cart'])).json.items).toMatchObject([{ dish_id: first.id, quantity: 2 }])
    const other = restaurantsIn('Bengaluru').find(r => r.isOpen && r.id !== kitchen.id)!, clash = await put(p, menuOf(other.id)[0]!.id, 1)
    expect(clash.json.error.code).toBe('DIFFERENT_RESTAURANT'); expect((await rest(p, 'GET', ['cart'])).json.items).toHaveLength(1)
    expect((await put(p, first.id, 0)).json.items).toEqual([])
  })
  test('a bill that no longer fits the tiffin is refused, and a new one works once', async () => {
    await put(p, first.id, 1); const old = await bill(p); await put(p, second.id, 1)
    const refused = await place(p, old.confirmation_id); expect(refused.status).toBe(422); expect(['CART_CHANGED', 'CONFIRMATION_INVALID', 'CONFIRMATION_EXPIRED']).toContain(refused.json.error.code)
    const now = await bill(p), done = await place(p, now.confirmation_id); expect(done.json.status).toBe('placed')
    const twice = await place(p, now.confirmation_id); expect(twice.json.error?.order_id ?? twice.json.order?.order_id).toBe(done.json.order.order_id)
  })
  test('above ₹2,000 the page has to ask a second time', async () => {
    const big = menuOf(kitchen.id).reduce((a, b) => (b.price > a.price ? b : a)), who = await person('Feast'); await put(who, big.id, Math.ceil((SECOND_CONFIRM_ABOVE * 2) / big.price))
    const asked = await place(who, (await bill(who)).confirmation_id); expect(asked.json).toMatchObject({ status: 'second_confirmation_required', order: null })
    expect((await place(who, asked.json.confirmation_id)).json.status).toBe('placed')
  })
  test('notes written for an AI are put in plain words on the page', async () => {
    const who = await person('Notes', { budget: 100, allergens: ['mustard'] }), big = menuOf(kitchen.id).reduce((a, b) => (b.price > a.price ? b : a)), r = await put(who, big.id, 20)
    const { warnings } = r.json as { warnings: string[] }; expect(warnings.length).toBeGreaterThanOrEqual(2)
    for (const w of warnings) { expect(w).toMatch(/user/); expect(forPerson(w)).not.toMatch(/user/i); expect(forPerson(w)).toMatch(/you|please/i) }
    expect(forPerson('Dosa Co 1 is in Pune and does not deliver to Delhi.')).toBe('Dosa Co 1 is in Pune and does not deliver to Delhi.')
  })
  test('a visitor can fill a tiffin but not order', async () => {
    const v = await visitor(); expect((await put(v as Person, first.id, 1)).json.items).toHaveLength(1)
    expect((await bill(v as Person)).error?.code).toBe('ADDRESS_NEEDED')
  })
})
