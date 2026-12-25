'use client'
import { useCallback, useEffect, useState } from 'react'
import type { PasskeyPage, SignedAnswer } from '@/server/passkeys'
import { api } from './api'
import { canPasskey, makeWith, signWith } from './passkey'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' }), hour = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
/** The passkeys of this account. Whatever makes it weaker asks for one of them first. */
export function Passkeys() {
  const [page, setPage] = useState<PasskeyPage | null>(null), [by, setBy] = useState<SignedAnswer | null>(null), [going, setGoing] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [note, setNote] = useState('')
  const load = useCallback(() => api<PasskeyPage>('/api/passkeys', undefined, 'GET', null).then(p => { setPage(p); setBy(null) }), [])
  useEffect(() => { load().catch(e => setError((e as Error).message)) }, [load])
  const act = async (body: () => Promise<object> | object, done: string) => {
    setBusy(true); setError(''); setNote('')
    try { setPage(await api<PasskeyPage>('/api/passkeys', await body(), 'POST', null)); setBy(null); setGoing(''); setNote(done) } catch (e) { setError((e as Error).message); await load().catch(() => {}) }
    setBusy(false)
  }
  // Two prompts need two presses, because Safari shows only one for each.
  const first = async () => { setBusy(true); setError(''); setNote(''); try { setBy(await signWith(page!.ask)); setNote('Good. Now make the new one.') } catch (e) { setError((e as Error).message) } setBusy(false) }
  if (!page) return error ? <p className="error" role="alert">{error}</p> : null
  const { passkeys, ask, always } = page, able = canPasskey()
  return (
    <div className="ways">
      <h4>Passkeys</h4>
      <p className="fine">A passkey is your fingerprint, your face or your screen lock. Orders from connected apps always need it.</p>
      {passkeys.length > 0 && <ul>{passkeys.map(k => (
        <li key={k.id} className={going === k.id ? 'open' : ''}>
          <span><b>Made in {k.label}</b><small>{k.remove_at ? `Will be removed on ${hour(k.remove_at)}` : `Added ${day(k.added)}${k.last_used ? `, last used ${day(k.last_used)}` : ''}`}</small></span>
          {k.remove_at ? <button className="btn quiet" disabled={busy} onClick={() => void act(() => ({ do: 'keep', id: k.id }), 'The passkey stays.')}>Keep it</button>
            : going !== k.id && <button className="btn quiet" disabled={busy} onClick={() => setGoing(k.id)} aria-label={`Remove the passkey made in ${k.label}`}>Remove</button>}
          {going === k.id && !k.remove_at && <div className="chips">
            <button className="btn danger" disabled={busy || !able} onClick={() => void act(async () => ({ do: 'remove', id: k.id, by: await signWith(ask) }), 'The passkey is removed.')}>Confirm with a passkey</button>
            <button className="btn quiet" disabled={busy} onClick={() => void act(() => ({ do: 'remove', id: k.id }), 'It will be removed in a day. Until then you can stop that here.')}>I lost it, remove it in a day</button>
            <button className="btn quiet" disabled={busy} onClick={() => setGoing('')}>Keep it</button>
          </div>}
        </li>
      ))}</ul>}
      {able ? <button className="btn quiet" disabled={busy} onClick={() => (passkeys.length && !by ? void first() : void act(async () => ({ do: 'add', made: await makeWith(ask), ...(by ? { by } : {}) }), 'The passkey is saved.'))}>{by ? 'Make the new passkey' : passkeys.length ? 'Add another passkey' : 'Make a passkey'}</button> : <p className="fine">This browser cannot use passkeys.</p>}
      {passkeys.length > 0 && <label className="tick"><input type="checkbox" checked={always} disabled={busy || !able} onChange={e => { const on = e.target.checked; void act(async () => ({ do: 'always', on, ...(on ? {} : { by: await signWith(ask) }) }), on ? 'Every order now needs your passkey.' : 'Orders in the chat here no longer need it.') }} /><span>Ask for it on every order, in the chat here too</span></label>}
      {note && <p className="fine" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
