'use client'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, finishing, fromGoogle, toGoogle, type Me } from './api'
import { Mark, Thinking } from './art'
import { forgetHere, HERE, keep, known, SECRET } from './session'
import { Setup, type Mode } from './Setup'

interface Ask { app: { name: string; host: string }; user: { name: string; email: string | null } }
const PROBLEM: Record<string, string> = { app: 'This app did not say who it is. Go back to it and connect again.', address: 'This app asked to send you to an address it never registered, so we stopped here. Connect again from the app itself.', request: 'This app asked in a way that Twiggy does not accept. Update the app and connect again.' }
const GOOGLE: Record<string, string> = { cancelled: 'Google login was cancelled.', expired: 'That took too long, or started in another browser. Try again.', busy: 'Too many tries. Wait a few minutes.', failed: 'Google login did not work. Try again, or use your email.', taken: 'That Google account already has a Twiggy account.' }
const Frame = ({ title, children }: { title: string; children: React.ReactNode }) => <main className="gate"><div className="setup"><div className="setup-head"><Mark size={52} /><h1>{title}</h1></div>{children}</div></main>

/** The page an app such as Claude opens. It logs the person in with Google, then asks whether that app may order for them. */
export function ConnectApp({ google }: { google: boolean }) {
  const [id, setId] = useState(''), [ask, setAsk] = useState<Ask | null>(null), [me, setMe] = useState<Me>(), [stage, setStage] = useState<'wait' | 'login' | 'rules' | 'ask' | 'done' | 'dead'>('wait'), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [mode, setMode] = useState<Mode>('login'), [swap, setSwap] = useState(false), [said, setSaid] = useState('')
  const read = useCallback(async (request: string, how: string) => {
    try { const a = await api<Ask>(`/api/connect?request=${request}`, undefined, 'GET', null); setAsk(a); if (a.user.email) return setStage('ask'); setMe(await api<Me>('/api/me', undefined, 'GET', null)); setStage('login') } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) { setNote((e as Error).message); return setStage('dead') }
      // Straight to Google the first time. Somebody who came back without a login gets to choose.
      if (google && !how) try { return await toGoogle({ request }) } catch (x) { setNote((x as Error).message); if (x instanceof ApiError && x.status === 404) return setStage('dead') }
      setStage('login')
    }
  }, [google])
  useEffect(() => { const arrive = () => {
    const q = new URLSearchParams(location.search), request = q.get('request') ?? '', how = q.get('google') ?? '', bad = q.get('problem')
    if (bad || !request) { setNote(PROBLEM[bad ?? 'app'] ?? PROBLEM.app!); return setStage('dead') }
    setId(request); setSaid(how); setNote(GOOGLE[how] ?? '')
    if (how === 'back' || how === 'linked') { keep(HERE, null); keep(SECRET, null) }
    if (how === 'new') return setStage('rules')
    void read(request, how)
  }; if (finishing()) void fromGoogle().then(arrive); else arrive() }, [read])
  const answer = async (allow: boolean) => { setBusy(true); setNote(''); try { const { url } = await api<{ url: string }>('/api/connect', { request: id, allow }, 'POST', null); setStage('done'); location.assign(url) } catch (e) { setNote((e as Error).message) } setBusy(false) }
  const go = async (keepGuest: boolean, leave = false) => { setBusy(true); setNote(''); try { if (leave) { await api('/api/auth/logout', {}, 'POST', null); forgetHere() } await toGoogle({ request: id, keep: keepGuest }) } catch (e) { setNote((e as Error).message); setBusy(false) } }
  const inside = () => { known('member'); keep(HERE, null); keep(SECRET, null); history.replaceState(null, '', `/connect?request=${id}`); setNote(''); setStage('wait'); void read(id, 'done') }
  const error = note && <p className="error" role="alert">{note}</p>
  if (stage === 'wait') return <main className="gate"><Thinking label="Opening your account" /></main>
  if (stage === 'dead') return <Frame title="This cannot be connected">{error}<Link className="btn quiet" href="/genie">Open Twiggy Genie</Link></Frame>
  if (stage === 'rules') return <main className="gate"><Setup mode="google" onMode={() => setStage('login')} onDone={inside} /></main>
  if (stage === 'done') return <Frame title={`Back to ${ask?.app.name ?? 'your app'}`}><p>If nothing happened, go back to the app yourself. You can close this page.</p></Frame>
  const guest = !!ask && !ask.user.email, app = ask?.app.name ?? 'the app'
  if (stage === 'login') return (
    <main className="gate"><div className="setup">
      <div className="setup-head"><Mark size={52} /><h1>{guest ? 'Sign up to connect an app' : 'Log in to connect your app'}</h1>{guest && <p>You are ordering as a guest, and only a real account can be connected.</p>}</div>
      {said === 'taken' && <button className="btn primary wide" disabled={busy} onClick={() => void go(false)}>Log in to that account</button>}
      <Setup key={`${mode}${guest}`} mode={guest && mode === 'login' && !swap ? 'keep' : mode} me={guest ? me : undefined} bare google={google} request={id} problem={note} onMode={m => { setNote(''); setSwap(true); setMode(m) }} onDone={inside} choices={['login', 'signup']} />
    </div></main>
  )
  return (
    <Frame title={`Let ${app} order for you?`}>
      <p>You are logged in as <b>{ask!.user.email}</b>. If you say yes, this app can:</p>
      <ul className="terms"><li>search food and fill a tiffin</li><li>ask to place an order, which happens only after you check the bill on this site and confirm it with your fingerprint, face or screen lock</li><li>ask to cancel an order or to change your profile, which happens only after your yes on this site</li><li>see your food rules, delivery address and orders. Your incognito orders are in no list it gets</li></ul>
      <p>It never sees your password. You can end the connection in your profile at any time.</p>
      <p className="warn">The app calls itself “{app}”, and Twiggy cannot check that. Say yes only if you started this yourself. You go back to {ask!.app.host === 'this computer' ? <b>a program on this computer</b> : <b>{ask!.app.host}</b>}.</p>
      {error}
      <div className="sheet-foot"><button className="btn primary" disabled={busy} onClick={() => void answer(true)}>Yes, connect it</button><button className="btn quiet" disabled={busy} onClick={() => void answer(false)}>No</button>{google && <button className="btn quiet" disabled={busy} onClick={() => void go(false, true)}>Use another account</button>}</div>
    </Frame>
  )
}
