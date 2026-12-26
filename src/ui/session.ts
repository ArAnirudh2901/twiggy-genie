import { api, ApiError } from './api'

export const HERE = 'twiggy-chat', BILL = 'twiggy-bill', SECRET = 'twiggy-incognito', TELL = 'twiggy-tell', CITY = 'twiggy-city', WANT = 'twiggy-want', FROM = 'twiggy-from', NO_SPOT = 'twiggy-no-spot'
export const kept = (key: string) => { try { return sessionStorage.getItem(key) } catch { return null } }
export const keep = (key: string, value: string | null) => { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key) } catch {} }
const CHOICE = 'twiggy-choice', LASTING = [CITY, NO_SPOT]
const device = { get: (key: string) => { try { return localStorage.getItem(key) } catch { return null } }, set: (key: string, value: string | null) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key) } catch {} } }
export type Choice = 'all' | 'needed'
export const choice = (): Choice | null => { const c = device.get(CHOICE); return c === 'all' || c === 'needed' ? c : null }
export function choose(c: Choice) {
  device.set(CHOICE, c); document.documentElement.dataset.choice = c
  for (const key of LASTING) device.set(key, c === 'all' ? kept(key) ?? device.get(key) : null)
}
/** Keeps a value for this tab, and for later visits only after a yes to the cookie question. */
export const remember = (key: string, value: string | null) => { keep(key, value); device.set(key, choice() === 'all' ? value : null) }
export const recall = (key: string) => kept(key) ?? (choice() === 'all' ? device.get(key) : null)
export async function eraseBrowser() {
  await logOut()
  for (const box of [localStorage, sessionStorage]) for (const key of Object.keys(box)) if (key.startsWith('twiggy')) box.removeItem(key)
  await new Promise(ok => { const r = indexedDB.deleteDatabase('twiggy'); r.onsuccess = r.onerror = r.onblocked = ok })
  for (const w of (await navigator.serviceWorker?.getRegistrations()) ?? []) await w.unregister()
}
export function known(who: 'guest' | 'member' | null) {
  try { if (who) localStorage.setItem('twiggy-known', who); else localStorage.removeItem('twiggy-known') } catch {}
  if (who) document.documentElement.dataset.known = who; else delete document.documentElement.dataset.known
}
export function forgetHere() { keep(HERE, null); keep(SECRET, null); known(null); try { localStorage.removeItem(TELL) } catch {} }
export async function logOut() {
  const secret = kept(SECRET)
  if (secret) await api(`/api/chats/${secret}`, undefined, 'DELETE', null).catch(e => { if (!(e instanceof ApiError && ['CHAT_GONE', 'UNAUTHORISED'].includes(e.code))) throw e })
  await api('/api/auth/logout', {}, 'POST', null); forgetHere()
}
