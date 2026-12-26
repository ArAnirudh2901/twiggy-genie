import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { SHELVES } from '@/domain/shelves'
import { KEPT } from '@/ui/kept'
import { choice, choose, CITY, keep, kept, NO_SPOT, recall, remember } from '@/ui/session'

const files = (glob: string) => [...new Bun.Glob(glob).scanSync('.')].map(f => [f, readFileSync(f, 'utf8')] as const)

describe('the cookie question', () => {
  const real = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage, document: globalThis.document }, put = (k: string, value: unknown) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  const box = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
  let device = box(), tab = box()
  const nextVisit = () => { tab = box(); put('sessionStorage', tab) }
  beforeEach(() => { device = box(); put('localStorage', device); nextVisit(); put('document', { documentElement: { dataset: {} } }) })
  afterAll(() => { for (const [k, v] of Object.entries(real)) put(k, v) })

  test('before an answer, and after "only what is needed", nothing optional outlives the tab', () => {
    for (const c of [null, 'needed'] as const) {
      if (c) choose(c); remember(CITY, 'Mumbai'); remember(NO_SPOT, '1'); expect([recall(CITY), recall(NO_SPOT)]).toEqual(['Mumbai', '1'])
      for (const k of KEPT) if (k.optional) expect(device.m.has(k.name)).toBe(false)
      nextVisit(); expect([recall(CITY), recall(NO_SPOT)]).toEqual([null, null])
    }
  })
  test('after a yes, the next visit knows both, and handing the city to Genie does not lose it', () => {
    remember(CITY, 'Pune'); choose('all'); expect(device.m.get(CITY)).toBe('Pune'); remember(CITY, 'Mumbai'); remember(NO_SPOT, '1')
    keep(CITY, null); expect(recall(CITY)).toBe('Mumbai'); nextVisit(); expect([recall(CITY), recall(NO_SPOT), kept(CITY)]).toEqual(['Mumbai', '1', null])
    remember(NO_SPOT, null); expect(recall(NO_SPOT)).toBeNull(); expect(device.m.has(NO_SPOT)).toBe(false)
  })
  test('taking the yes back erases what it allowed, and a made-up answer counts as none', () => {
    choose('all'); remember(CITY, 'Mumbai'); choose('needed'); expect(device.m.has(CITY)).toBe(false); expect(choice()).toBe('needed')
    device.m.set('twiggy-choice', 'everything'); device.m.set(CITY, 'Mumbai'); nextVisit(); expect([choice(), recall(CITY)]).toEqual([null, null])
  })
  test('a browser that refuses storage still works', () => {
    const no = () => { throw new Error('denied') }; put('localStorage', { getItem: no, setItem: no, removeItem: no }); put('sessionStorage', { getItem: no, setItem: no, removeItem: no })
    choose('all'); remember(CITY, 'Mumbai'); expect([choice(), recall(CITY)]).toEqual([null, null])
  })
})

test('the cookies page lists every name the code can store, and no other', () => {
  const NOT_STORED = new Set(['twiggy-order', 'twiggy_session']), used = new Set<string>()
  for (const [f, text] of [...files('src/ui/**/*.{ts,tsx}'), ...files('src/server/**/*.ts')]) if (!f.endsWith('ui/kept.ts')) for (const [, name] of text.matchAll(/['"`]((?:__Host-)?twiggy(?:[-_][a-z]+)*)['"`]/g)) if (!NOT_STORED.has(name!)) used.add(name!)
  expect([...used].filter(n => /^(?:__Host-)?twiggy/.test(n)).sort()).toEqual(KEPT.map(k => k.name).sort())
})
test('only the start script, the storage helpers and named notes touch lasting storage', () => {
  for (const [f, text] of files('src/ui/**/*.{ts,tsx}')) for (const [, key] of text.matchAll(/localStorage\.setItem\(([^,)]+)/g)) expect([f, ['key', 'TELL', "'twiggy-known'", "'twiggy-ref'"].includes(key!)]).toEqual([f, true])
})
test('every footer link leads to a page and a heading that exist', () => {
  const footer = readFileSync('src/ui/Footer.tsx', 'utf8') + readFileSync('src/ui/SmallPrint.tsx', 'utf8') + readFileSync('src/ui/CookieNote.tsx', 'utf8'), links = [...footer.matchAll(/(?:, |href=")['"]?(\/[a-z][^'"`]*|\/)['"]/g)].map(m => m[1]!)
  expect(links.length).toBeGreaterThan(14)
  for (const l of new Set(links)) {
    const [path, id] = l.replace(/\?.*/, '').split('#'), page = [`src/app${path}/page.tsx`, `src/app/(info)${path}/page.tsx`, `src/app${path}/route.ts`].find(existsSync)
    expect([l, !!page]).toEqual([l, true]); if (id) expect([l, readFileSync(page!, 'utf8').includes(`id="${id}"`)]).toEqual([l, true])
  }
  for (const [, name] of footer.matchAll(/shelfPath\('([^']+)'\)/g)) expect(SHELVES.map(s => s.name)).toContain(name!)
})
