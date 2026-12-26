import { expect, test } from 'bun:test'
import { provenKey } from '@/server/device'
import { BOOT_SCRIPT, PROOF_SCRIPT } from '@/ui/proof'

function boot(path: string, store: Record<string, string> = {}) {
  const sent: { url: string; headers: Record<string, string> }[] = [], kept = { ...store }, window: any = {}, html = { dataset: {} as Record<string, string> }, box = { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v) }, u = new URL(path, 'https://food.test')
  new Function('window', 'document', 'location', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch', BOOT_SCRIPT)(window, { documentElement: html }, u, box, box, { open: () => { throw new Error('blocked') } }, async (url: string, init: any) => { sent.push({ url, headers: init.headers }); return new Response('{}') })
  return { window, sent, kept, html }
}
const signed = (proof: string, method: string, url: string) => new Request(`https://food.test${url}`, { method, headers: { 'x-twiggy-proof': proof } })

test('what the page signs is what the server accepts, for this call only and with one key', async () => {
  const { window } = boot('/'), a = await window.twiggyProof('GET', '/api/me?x=1&y=%20'), b = await window.twiggyProof('POST', '/api/chat'), key = provenKey(signed(a, 'GET', '/api/me?x=1&y=%20'))
  expect(key).toHaveLength(87); expect(provenKey(signed(b, 'POST', '/api/chat'))).toBe(key); expect(provenKey(signed(a, 'POST', '/api/me?x=1&y=%20'))).toBeNull(); expect(provenKey(signed(a, 'GET', '/api/me'))).toBeNull()
  for (let i = 0; i < 40; i++) expect(provenKey(signed(await window.twiggyProof('GET', `/p/${i}`), 'GET', `/p/${i}`))).toBe(key)
})
test('a wrong clock is put right by what the server says', async () => {
  const { window } = boot('/'), now = Date.now(); window.twiggyProof.clock(now - 3_600_000); const late = signed(await window.twiggyProof('GET', '/'), 'GET', '/'); expect(() => provenKey(late)).toThrow('clock'); window.twiggyProof.clock(now); expect(provenKey(signed(await window.twiggyProof('GET', '/'), 'GET', '/'))).not.toBeNull()
})
test('the app asks for its first screen at once, signed, and an invitation code is kept', async () => {
  const { window, sent, kept, html } = boot('/genie?ref=ABCD1234', { 'twiggy-known': 'member', 'twiggy-chat': 'c1' }); await window.twiggyEarly.res; expect(sent[0]).toMatchObject({ url: '/api/me', headers: { 'x-twiggy-chat': 'c1' } }); expect(provenKey(signed(sent[0]!.headers['x-twiggy-proof']!, 'GET', '/api/me'))).not.toBeNull(); expect([kept['twiggy-ref'], html.dataset.known]).toEqual(['ABCD1234', 'member'])
})
test('the menu and the orders page ask early too, other pages do not', async () => {
  const early = async (at: string) => { const b = boot(at, { 'twiggy-known': 'member' }); await b.window.twiggyEarly?.res; return b.sent.map(s => s.url).filter(u => u === '/api/me') }
  for (const at of ['/menu', '/menu?for=Biryani', '/orders', '/genie']) expect([at, await early(at)]).toEqual([at, ['/api/me']])
  for (const at of ['/help', '/menus', '/x/menu']) expect([at, await early(at)]).toEqual([at, []])
})
test('nothing is asked for while a Google login still has to finish', () => { expect(boot('/genie?google=finish#code=c&state=s').sent).toHaveLength(0) })
test('a storage hiccup does not cost the browser its key', async () => {
  const kept = new Map<string, unknown>(); let opens = 0
  const later = (r: any, result?: unknown) => { queueMicrotask(() => { r.result = result; r.onsuccess?.() }); return r }
  const db = { close() {}, transaction() { const t: any = { objectStore: () => ({ get: (k: string) => later({}, kept.get(k)), put: (v: unknown, k: string) => void kept.set(k, v) }) }; setTimeout(() => t.oncomplete(), 5); return t } }
  const page = () => { const window: any = {}; new Function('window', 'location', 'indexedDB', PROOF_SCRIPT)(window, new URL('https://food.test/'), { open: () => { if (opens++ % 2 === 0) throw new Error('hiccup'); return later({}, db) } }); return window }
  const key = async () => (await page().twiggyProof('GET', '/x')).slice(0, 87), first = await key(); expect(await key()).toBe(first); expect(opens).toBe(4)
})
