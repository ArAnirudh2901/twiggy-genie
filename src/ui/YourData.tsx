'use client'
import { useState, type FormEvent } from 'react'
import { api, type Me } from './api'
import { Password } from './Setup'

const WORD = 'delete'
export function YourData({ me, onNote, onDelete }: { me: Me; onNote: (text: string) => void; onDelete: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const others = async () => { setBusy(true); setError(''); try { await api('/api/auth/others', undefined, 'DELETE'); onNote('Every other browser, connected app and group link is logged out.') } catch (e) { setError((e as Error).message) } setBusy(false) }
  return (
    <section className="data" aria-labelledby="data-h">
      <h3 id="data-h">Your data</h3>
      {me.user.email && <button className="btn quiet" disabled={busy} onClick={() => void others()}>Log out everywhere else</button>}
      <a className="btn quiet" href="/api/me/export" download>Download my data</a>
      <button className="btn quiet risky" onClick={onDelete}>Delete my account</button>
      {error && <p className="error" role="alert">{error}</p>}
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
