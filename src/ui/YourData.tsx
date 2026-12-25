'use client'
import { useEffect, useState, type FormEvent } from 'react'
import type { WaysIn } from '@/server/auth'
import { api, type Me } from './api'
import { Passkeys } from './Passkeys'
import { Password } from './Setup'

const WORD = 'delete'
const ago = (iso: string) => { const h = Math.round((Date.now() - Date.parse(iso)) / 3_600_000); return h < 1 ? 'in the last hour' : h < 24 ? `${h} ${h === 1 ? 'hour' : 'hours'} ago` : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' }) }
/** Every browser and app that can use this account, each with its own way out. */
function Ways() {
  const [w, setW] = useState<WaysIn | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState('')
  const load = () => api<WaysIn>('/api/me/ways', undefined, 'GET', null).then(setW, e => setError(e.message))
  useEffect(() => { void load() }, [])
  const end = async (id: string) => { setBusy(id); setError(''); try { await api('/api/me/ways', { id }, 'DELETE', null); await load() } catch (e) { setError((e as Error).message) } setBusy('') }
  const row = (id: string, name: string, detail: string, here = false) => <li key={id}><span><b>{name}</b><small>{detail}</small></span>{!here && <button className="btn quiet" disabled={!!busy} onClick={() => void end(id)} aria-label={`${detail.startsWith('Goes') ? 'Disconnect' : 'Log out'} ${name}`}>End</button>}</li>
  if (error && !w) return <p className="error" role="alert">{error}</p>
  if (!w) return null
  return (
    <div className="ways">
      <h4>Logged in on</h4><ul>{w.browsers.map(b => row(b.id, b.name, b.here ? 'This browser' : `Last used ${ago(b.last_used)}`, b.here))}</ul>
      {w.apps.length > 0 && <><h4>Connected apps</h4><ul>{w.apps.map(a => row(a.id, a.name, `${a.host ? `Goes back to ${a.host}, last` : 'Last'} used ${ago(a.last_used)}`))}</ul></>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
export function YourData({ me, onNote, onDelete }: { me: Me; onNote: (text: string) => void; onDelete: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const others = async () => { setBusy(true); setError(''); try { await api('/api/auth/others', undefined, 'DELETE'); onNote('Every other browser, connected app and group link is logged out.') } catch (e) { setError((e as Error).message) } setBusy(false) }
  // Not a plain link: a link that fails, for example without internet, says nothing.
  const download = async () => {
    setBusy(true); setError('')
    try {
      const url = URL.createObjectURL(new Blob([JSON.stringify(await api<object>('/api/me/export'), null, 2)], { type: 'application/json' }))
      Object.assign(document.createElement('a'), { href: url, download: 'twiggy-genie-data.json' }).click(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  return (
    <section className="data" aria-labelledby="data-h">
      <h3 id="data-h">Your data</h3>
      {error && <p className="error" role="alert">{error}</p>}
      <Ways />
      <Passkeys />
      {me.user.email && <><button className="btn quiet" disabled={busy} onClick={() => void others()}>Log out everywhere else</button><p className="fine">This also disconnects Claude, Cursor and your group links.</p></>}
      <button className="btn quiet" disabled={busy} onClick={() => void download()}>Download my data</button>
      <button className="btn quiet risky" onClick={onDelete}>Delete my account</button>
    </section>
  )
}
/** An account with a password asks for it. The others have none, so they type a word instead. */
export function DeleteAccount({ me, onDone }: { me: Me; onDone: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), secret = !!me.user.email && !me.user.by_google
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setError('')
    const f = new FormData(e.currentTarget)
    if (!secret && String(f.get('word')).trim().toLowerCase() !== WORD) return setError(`Type ${WORD} to go on.`)
    setBusy(true); try { await api('/api/me', secret ? { password: String(f.get('password')) } : {}, 'DELETE'); onDone() } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  return (
    <form className="setup" onSubmit={submit}>
      <p>This deletes your profile, chats, orders, savings, week plan and connected apps for good. It cannot be undone.</p>
      {me.orders.some(o => o.can_cancel) && <p className="warn">You have an order on its way. Once the account is gone, you cannot track or cancel it.</p>}
      {secret ? <><input type="email" autoComplete="username" value={me.user.email!} readOnly hidden /><Password label="Your password" /></> : <label className="field"><span>Type {WORD} to confirm</span><input name="word" required autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={20} /></label>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn danger wide" disabled={busy}>Delete my account</button>
    </form>
  )
}
