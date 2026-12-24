import { api, ApiError } from './api'

// Session storage belongs to one tab and is gone when the tab closes.
export const HERE = 'twiggy-chat', SECRET = 'twiggy-incognito', TELL = 'twiggy-tell'
export const kept = (key: string) => { try { return sessionStorage.getItem(key) } catch { return null } }
export const keep = (key: string, value: string | null) => { try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key) } catch { /* private mode */ } }
/** Tells the front page, one static file, whom to greet. It holds no name and gives no access. See the script in layout.tsx. */
export function known(who: 'guest' | 'member' | null) {
  try { if (who) localStorage.setItem('twiggy-known', who); else localStorage.removeItem('twiggy-known') } catch { /* private mode */ }
  if (who) document.documentElement.dataset.known = who; else delete document.documentElement.dataset.known
}
/** Clears what this browser remembers about the person. */
export function forgetHere() { keep(HERE, null); keep(SECRET, null); known(null); try { localStorage.removeItem(TELL) } catch { /* private mode */ } }
export async function logOut() {
  const secret = kept(SECRET)
  if (secret) await api(`/api/chats/${secret}`, undefined, 'DELETE', null).catch(e => { if (!(e instanceof ApiError && ['CHAT_GONE', 'UNAUTHORISED'].includes(e.code))) throw e })
  await api('/api/auth/logout', {}, 'POST', null); forgetHere()
}
