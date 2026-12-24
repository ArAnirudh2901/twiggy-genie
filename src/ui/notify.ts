import { TELL } from './session'

const want = () => { try { return localStorage.getItem(TELL) === '1' } catch { return false } }
export const canTell = () => typeof Notification !== 'undefined' && 'serviceWorker' in navigator && Notification.permission !== 'denied'
export const telling = () => canTell() && Notification.permission === 'granted' && want()
/** Call it from a click, because browsers ask for permission only then. */
export async function startTelling(): Promise<boolean> {
  if ((await Notification.requestPermission()) !== 'granted') return false
  await navigator.serviceWorker.register('/sw.js')
  try { localStorage.setItem(TELL, '1') } catch { /* private mode */ }
  return true
}
/** Shows a message only while the page is in the background. In front of the person, the page itself shows the change. */
export async function tell(title: string, body: string) {
  if (!telling() || !document.hidden) return
  const worker = await navigator.serviceWorker.getRegistration()
  await worker?.showNotification(title, { body, icon: '/icon-192.png', tag: 'twiggy-order' })
}
