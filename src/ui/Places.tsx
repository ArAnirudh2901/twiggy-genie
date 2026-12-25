'use client'
import { useState, type FormEvent } from 'react'
import { api, type Me } from './api'
import { TrashIcon } from './art'
import { SpotPicker, type Spot } from './Spot'

type Saved = Me['user']['places'][number]
const using = (u: Me['user'], p: Saved) => u.pinned && p.address === u.address && p.city === u.city && p.recipient === u.recipient
/** Where the food goes: one of the saved places, or a new address with its location. */
export function Places({ me, why, onDone, onChange }: { me: Me; why?: string; onDone: (address: string) => void; onChange: () => void }) {
  const u = me.user, [fresh, setFresh] = useState(!u.places.length), [other, setOther] = useState(false), [spot, setSpot] = useState<Spot | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const act = async (work: () => Promise<unknown>, done?: () => void) => { setBusy(true); setError(''); try { await work(); done?.() } catch (e) { setError((e as Error).message) } setBusy(false) }
  const use = (p: Saved) => act(() => api('/api/place', { address: p.address, lat: p.lat, lng: p.lng, recipient: p.recipient }, 'PUT'), () => onDone(p.address))
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget), address = String(f.get('address')).trim(), recipient = other ? String(f.get('recipient')).trim() : null
    if (!spot) return setError('Share the location, or search for the area.')
    void act(() => api('/api/place', { address, recipient, lat: spot.lat, lng: spot.lng }, 'PUT'), () => onDone(address))
  }
  return (
    <div className="setup places">
      {why && <p>{why}</p>}
      {u.places.length > 0 && <ul className="saved">{u.places.map(p => <li key={`${p.address}${p.city}`}>
        <button type="button" className="saved-use" aria-pressed={using(u, p)} disabled={busy} onClick={() => void use(p)}><b>{p.recipient ? `${p.recipient}, ` : ''}{p.address}</b><small>{p.city}{using(u, p) ? ', delivering here' : ''}</small></button>
        {!using(u, p) && <button type="button" className="icon" disabled={busy} aria-label={`Forget ${p.address}`} onClick={() => void act(() => api('/api/place', { address: p.address, city: p.city }, 'DELETE'), onChange)}><TrashIcon size={20} /></button>}
      </li>)}</ul>}
      {!fresh ? <button type="button" className="btn quiet" onClick={() => setFresh(true)}>Deliver to a new address</button> : (
        <form className="setup" onSubmit={submit}>
          <div className="picks" role="group" aria-label="Who is it for?">{[[false, 'For me'], [true, 'For someone else']].map(([v, label]) => <button key={String(v)} type="button" className="chip" aria-pressed={other === v} onClick={() => { if (other === v) return; setOther(v as boolean); setSpot(null) }}>{label}</button>)}</div>
          {other && <label className="field"><span>Their name</span><input name="recipient" required maxLength={60} autoComplete="off" /></label>}
          <label className="field"><span>Address</span><textarea name="address" required minLength={8} maxLength={200} rows={2} autoComplete={other ? 'off' : 'street-address'} placeholder="Flat, building, street and landmark" /></label>
          {/* Someone else's food must not go to where this phone is, so the device is asked only for one's own. */}
          <SpotPicker key={String(other)} city={u.city} auto={!other} spot={spot} onSpot={setSpot} />
          <button className="btn primary wide" disabled={busy}>Deliver here</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
