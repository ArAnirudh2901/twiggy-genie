import { api, ApiError } from './api'

export const HERE = 'twiggy-chat', BILL = 'twiggy-bill', SECRET = 'twiggy-incognito', TELL = 'twiggy-tell', CITY = 'twiggy-city', WANT = 'twiggy-want', FROM = 'twiggy-from', NO_SPOT = 'twiggy-no-spot'
export const kept = (key: string) => { try { return sessionStorage.getItem(key) } catch { return null } }
export const keep = (key: string, value: string | null) => { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key) } catch {} }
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
