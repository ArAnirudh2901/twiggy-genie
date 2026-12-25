'use client'
import { useState } from 'react'
import type { Line, Waiting } from '@/server/profile'
import { ALLERGEN_LABEL, api, DIET_LABEL, rupees } from './api'
import { SpotPicker, type Spot } from './Spot'

const NAME: Record<Line, string> = { diet: 'What you eat', allergens: 'Allergies', kitchen: 'Kitchens', budget: 'Usual budget', address: 'Delivery address' }
const KITCHEN = { any: 'Any kitchen', no_meat: 'No meat cooked there', pure_veg: 'Fully vegetarian only' }
function words(line: Line, v: Waiting['lines'][number]['after']): string {
  if (line === 'diet') return DIET_LABEL[v.diet!]!
  if (line === 'allergens') return v.allergens!.map(a => ALLERGEN_LABEL[a] ?? a).join(', ') || 'None'
  if (line === 'kitchen') return KITCHEN[v.kitchen!]
  if (line === 'budget') return v.budget ? rupees(v.budget) : 'No limit'
  return `${v.recipient ? `${v.recipient}, ` : ''}${v.address}, ${v.city}`
}
/** Shows a change that an agent asked for, old next to new. Only these buttons can allow it, and nothing here was written by the agent except the new value itself. */
export function Approve({ change, onDone }: { change: Waiting; onDone: (allowed: boolean) => void }) {
  const [on, setOn] = useState<Line[]>(change.lines.map(l => l.line)), [spot, setSpot] = useState<Spot | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const address = change.lines.find(l => l.line === 'address')?.after, needsSpot = !!address && on.includes('address')
  const answer = async (allow: Line[]) => {
    if (allow.includes('address') && !spot) return setError('Pick the location of the new address first.')
    setBusy(true); setError('')
    try { await api('/api/change', { id: change.id, allow, ...(allow.includes('address') ? { place: { address: address!.address, recipient: address!.recipient, lat: spot!.lat, lng: spot!.lng } } : {}) }); onDone(allow.length > 0) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <div className="setup">
      <p>An assistant asked to change this in your profile. Nothing changes unless you allow it. If you did not ask for it, refuse.</p>
      <ul className="changes">{change.lines.map(l => (
        <li key={l.line}>
          {change.lines.length > 1 ? <label className="tick"><input type="checkbox" checked={on.includes(l.line)} onChange={e => setOn(e.target.checked ? [...on, l.line] : on.filter(x => x !== l.line))} /><span>{NAME[l.line]}</span></label> : <h3>{NAME[l.line]}</h3>}
          <dl><div><dt>Now</dt><dd>{words(l.line, l.before)}</dd></div><div><dt>New</dt><dd><b>{words(l.line, l.after)}</b></dd></div></dl>
        </li>
      ))}</ul>
      {needsSpot && <SpotPicker city={address.city!} auto={false} spot={spot} onSpot={setSpot} />}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="sheet-foot"><button className="btn primary" disabled={busy || !on.length} onClick={() => void answer(on)}>Allow</button><button className="btn quiet" disabled={busy} onClick={() => void answer([])}>Refuse</button></div>
    </div>
  )
}
