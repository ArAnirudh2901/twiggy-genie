'use client'
import { useCallback, useEffect, useState } from 'react'
import { startTelling, stopTelling, telling } from './notify'
import { choice, choose, eraseBrowser, type Choice } from './session'
import { whereAmI } from './Spot'

type Can = PermissionState | 'none' | 'unknown'
type Name = 'geolocation' | 'microphone' | 'notifications'
const ASKS: { name: Name; title: string; why: string; ask: () => Promise<unknown> }[] = [
  { name: 'geolocation', title: 'Location', why: 'Fills in your city and the spot to deliver to. The menu asks on your first visit. If you say no, you pick the city yourself.', ask: whereAmI },
  { name: 'microphone', title: 'Microphone', why: 'Turns your voice into text for Genie. It listens only while the microphone button is on.', ask: () => navigator.mediaDevices.getUserMedia({ audio: true }).then(s => s.getTracks().forEach(t => t.stop())) },
  { name: 'notifications', title: 'Notifications', why: 'Tells you when your order moves on, while Twiggy is open in another tab.', ask: startTelling },
]
const SITE_SETTINGS = 'open the settings for this site beside the web address'
async function look(name: Name): Promise<Can> {
  if (name === 'notifications') return typeof Notification === 'undefined' || !('serviceWorker' in navigator) ? 'none' : Notification.permission === 'default' ? 'prompt' : Notification.permission
  if (name === 'microphone' ? !navigator.mediaDevices : !navigator.geolocation) return 'none'
  try { return (await navigator.permissions.query({ name: name as PermissionName })).state } catch { return 'unknown' }
}
const SAYS: Record<Can, string> = { granted: `Allowed. To stop it, ${SITE_SETTINGS}.`, denied: `Blocked. To allow it, ${SITE_SETTINGS}, then load the page again.`, prompt: 'Not allowed yet.', unknown: 'This browser does not say whether it is allowed.', none: 'This browser does not offer it.' }

export function Remember() {
  const [now, setNow] = useState<Choice | null>(null), [ready, setReady] = useState(false)
  useEffect(() => { setNow(choice()); setReady(true) }, [])
  const pick = (c: Choice) => { choose(c); setNow(c) }
  return (
    <fieldset className="choices" disabled={!ready}>
      <legend>What may Twiggy remember in this browser?</legend>
      <label><input type="radio" name="remember" checked={now === 'needed'} onChange={() => pick('needed')} /><span><b>Only what is needed</b><small>Logging in and the things you start yourself, such as an open chat or an invitation.</small></span></label>
      <label><input type="radio" name="remember" checked={now === 'all'} onChange={() => pick('all')} /><span><b>My city and my answer about location too</b><small>So that your next visit starts in the right city and does not ask again.</small></span></label>
      <p className="fine" role="status">{!ready ? '' : now ? 'Saved in this browser.' : 'You have not answered yet, so only what is needed is kept.'}</p>
    </fieldset>
  )
}
export function Permissions() {
  const [can, setCan] = useState<Partial<Record<Name, Can>>>({}), [tells, setTells] = useState(false), [trouble, setTrouble] = useState<{ name: Name; text: string } | null>(null), [busy, setBusy] = useState(false)
  const refresh = useCallback(async () => { const all = await Promise.all(ASKS.map(async a => [a.name, await look(a.name)] as const)); setCan(Object.fromEntries(all)); setTells(telling()) }, [])
  useEffect(() => { void refresh(); addEventListener('focus', refresh); return () => removeEventListener('focus', refresh) }, [refresh])
  const allow = async (a: (typeof ASKS)[number]) => { setBusy(true); setTrouble(null); try { await a.ask() } catch (e) { setTrouble({ name: a.name, text: a.name === 'microphone' ? 'The microphone did not start. Check that one is connected and allowed.' : (e as Error).message }) } await refresh(); setBusy(false) }
  return (
    <ul className="allow">{ASKS.map(a => { const s = can[a.name], quiet = a.name === 'notifications' && s === 'granted' && !tells; return (
      <li key={a.name}>
        <div><h3>{a.title}</h3><p>{a.why}</p><p className="fine" role="status">{s ? (quiet ? 'Allowed in the browser, but turned off here.' : SAYS[s]) : 'Checking'}</p>{trouble?.name === a.name && <p className="error" role="alert">{trouble.text}</p>}</div>
        {(s === 'prompt' || s === 'unknown' || quiet) && <button className="btn quiet" disabled={busy} onClick={() => void allow(a)} aria-label={`${quiet ? 'Turn on' : 'Allow'} ${a.title.toLowerCase()}`}>{quiet ? 'Turn on' : 'Allow'}</button>}
        {a.name === 'notifications' && s === 'granted' && tells && <button className="btn quiet" onClick={() => { stopTelling(); setTells(false) }} aria-label="Turn off notifications">Turn off</button>}
      </li>
    ) })}</ul>
  )
}
export function Erase() {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const go = async () => { setBusy(true); setError(''); try { await eraseBrowser(); location.replace('/') } catch (e) { setError((e as Error).message); setBusy(false) } }
  if (!sure) return <button className="btn quiet risky" onClick={() => setSure(true)}>Erase everything in this browser</button>
  return <div className="erase" role="group" aria-label="Erase everything in this browser"><p>This logs you out here and erases every cookie and note in the lists above. If you have no account, your chat and tiffin are gone for good. An account keeps its chats and orders.</p>{error && <p className="error" role="alert">{error}</p>}<div><button className="btn danger" disabled={busy} onClick={() => void go()}>Erase and log out</button><button className="btn quiet" disabled={busy} onClick={() => setSure(false)}>Keep it</button></div></div>
}
