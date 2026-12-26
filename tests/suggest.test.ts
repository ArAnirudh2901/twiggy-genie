import { describe, expect, test } from 'bun:test'
import { pinInCity } from '@/domain/geo'
import { search } from '@/domain/search'
import { ALLERGENS, CITIES, DIETS, type Eater } from '@/domain/types'
import { foodTerms } from '@/domain/search'
import { readUtterance } from '@/domain/utterance'
import { ideas } from '@/server/agent/quick'
import { examplePool, finds, KINDS } from '@/server/agent/suggest'
import { one, pickExamples, subject } from '@/ui/examples'

const at = (hour: number) => new Date(Date.UTC(2026, 11, 24, hour - 5, 0))
describe('suggestions', () => {
  test('the landing pool is varied, and every example finds food in the preselected city', () => {
    const pool = examplePool(), eater: Eater = { city: 'Bengaluru', diet: 'veg', allergens: [], location: pinInCity('Bengaluru') }
    for (const k of KINDS) { expect(pool[k].length).toBeGreaterThanOrEqual(12); expect(new Set(pool[k]).size).toBe(pool[k].length); for (const t of pool[k]) expect([t, finds(t, eater)]).toEqual([t, true]) }
    for (const t of pool.full) { const u = readUtterance(t); expect([t, !!u.maxTotal, !!u.maxEta, u.avoidAllergens.length > 0]).toEqual([t, true, true, true]) }
  })
  test('ideas in Genie fit the person: each named dish is one they may order now', () => {
    for (const city of CITIES) for (const diet of DIETS) for (const hour of [7, 13, 17, 20, 23]) for (const a of ALLERGENS.slice(0, 4)) {
      const eater: Eater = { city, diet, allergens: [a], location: pinInCity(city) }
      for (const c of ideas(eater, at(hour)).chips) { const max = readUtterance(c).maxTotal; if (foodTerms(c).length) { const r = search(eater, { query: foodTerms(c).join(' '), maxPrice: max }); expect([c, r.hits.length > 0]).toEqual([c, true]) } }
    }
  })
  test('visitors get different landing examples, and no two on one screen share a dish', () => {
    const pool = examplePool(), seen = new Set<string>()
    for (let i = 0; i < 500; i++) {
      const first = one(pool.full)!, tries = pickExamples(pool, [first]), next = pickExamples(pool, [first, ...tries])
      for (const screen of [[first, ...tries], [first, ...next]]) { expect(screen.length).toBe(4); expect(new Set(screen.map(subject)).size).toBe(4) }
      expect(next.some(t => tries.includes(t))).toBe(false); seen.add([first, ...tries].join('|'))
    }
    expect(seen.size).toBeGreaterThan(480)
  })
  test('one row never offers the same dish twice', () => {
    const e: Eater = { city: 'Bengaluru', diet: 'veg', allergens: [], location: pinInCity('Bengaluru') }
    for (let i = 0; i < 400; i++) { const { chips } = ideas(e, at(i % 24)), dishes = chips.map(c => c.toLowerCase().replace(/ under ₹\d+$/, '')); expect([chips, chips.length, new Set(dishes).size]).toEqual([chips, 4, 4]) }
  })
  test('people do not all see the same ideas', () => { const e: Eater = { city: 'Bengaluru', diet: 'nonveg', allergens: [], location: pinInCity('Bengaluru') }; expect(new Set(Array.from({ length: 60 }, () => ideas(e, at(20)).chips.join('|'))).size).toBeGreaterThan(40) })
})
