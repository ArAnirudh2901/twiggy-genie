'use client'
import { useState, type ReactNode } from 'react'
import type { Place } from '@/server/db/schema'
import type { Line, Waiting } from '@/server/profile'
import { ALLERGEN_LABEL, api, DIET_LABEL, rupees } from './api'
import { SpotPicker, type Spot } from './Spot'

const NAME: Record<Line, string> = { name: 'Your name', diet: 'What you eat', allergens: 'Allergies', kitchen: 'Kitchens', budget: 'Usual budget', address: 'Delivery address', marks: 'Dishes you marked' }
const KITCHEN = { any: 'Any kitchen', no_meat: 'No meat cooked there', pure_veg: 'Fully vegetarian only' }, MARK = { loved: 'Loved', disliked: 'Not again' }
type Side = Waiting['lines'][number]['after']
const allergen = (a: string) => ALLERGEN_LABEL[a] ?? a
/** One side of the comparison. What goes away is struck through on the left, and what is new is bold on the right. */
function Value({ line, v, other, names, now }: { line: Line; v: Side; other: Side; names: Record<string, string>; now: boolean }): ReactNode {
  const all = (s: string) => (now ? s : <ins>{s}</ins>)
  if (line === 'allergens') return !v.allergens!.length ? 'None' : v.allergens!.map((a, i) => { const both = other.allergens!.includes(a), Tag = both ? 'span' : now ? 'del' : 'ins'; return <span key={a}>{i > 0 && ', '}<Tag>{allergen(a)}</Tag></span> })
  if (line === 'marks') return <ul>{Object.entries(v.marks!).map(([id, m]) => <li key={id}><small>{names[id]}</small>{all(m ? MARK[m] : 'No mark')}</li>)}</ul>
  if (line === 'name') return all(v.name!)
  if (line === 'diet') return all(DIET_LABEL[v.diet!]!)
  if (line === 'kitchen') return all(KITCHEN[v.kitchen!])
  if (line === 'budget') return all(v.budget ? rupees(v.budget) : 'No limit')
  return all(`${v.recipient ? `${v.recipient}, ` : ''}${v.address}, ${v.city}`)
}
/** Shows a change that an assistant asked for, old next to new. Nothing in the profile moves before Apply, and nothing here was written by the assistant except the new value itself. */
export function Approve({ change, places, onDone }: { change: Waiting; places: Place[]; onDone: (applied: boolean) => void }) {
  const [on, setOn] = useState<Line[]>(change.lines.map(l => l.line)), [spot, setSpot] = useState<Spot | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const address = change.lines.find(l => l.line === 'address')?.after, known = !!address && places.some(p => p.address === address.address && p.city === address.city && p.recipient === address.recipient), needsSpot = !!address && !known && on.includes('address')
  const answer = async (allow: Line[]) => {
    const pin = allow.includes('address') && !known
    if (pin && !spot) return setError('Pick the location of the new address first.')
    setBusy(true); setError('')
    try { await api('/api/change', { id: change.id, allow, ...(pin ? { place: { address: address!.address, recipient: address!.recipient, lat: spot!.lat, lng: spot!.lng } } : {}) }); onDone(allow.length > 0) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <div className="setup">
      <p>An assistant asked for this, and nothing is changed yet. Compare the two, then press Apply. If you did not ask for it, keep things as they are.{change.tight && ' Until you answer, your current tiffin follows the stricter food rule.'}</p>
      <ul className="changes">{change.lines.map(l => {
        const back = l.line === 'allergens' && on.includes(l.line) ? l.before.allergens!.filter(a => !l.after.allergens!.includes(a)) : []
        return (
          <li key={l.line}>
            {change.lines.length > 1 ? <label className="tick"><input type="checkbox" checked={on.includes(l.line)} disabled={busy} onChange={e => setOn(e.target.checked ? [...on, l.line] : on.filter(x => x !== l.line))} /><span>{NAME[l.line]}</span></label> : <h3>{NAME[l.line]}</h3>}
            <dl><div><dt>Now</dt><dd><Value line={l.line} v={l.before} other={l.after} names={change.names} now /></dd></div><div><dt>New</dt><dd><Value line={l.line} v={l.after} other={l.before} names={change.names} now={false} /></dd></div></dl>
            {back.length > 0 && <p className="warn">Dishes with {back.map(a => allergen(a).toLowerCase()).join(' and ')} will be offered to you again.</p>}
            {l.line === 'address' && needsSpot && <div className="pin"><p>Where is the new address?</p><SpotPicker city={address.city!} auto={false} spot={spot} onSpot={setSpot} /></div>}
          </li>
        )
      })}</ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="sheet-foot"><button className="btn primary" disabled={busy || !on.length} onClick={() => void answer(on)}>Apply</button><button className="btn quiet" disabled={busy} onClick={() => void answer([])}>Keep things as they are</button></div>
    </div>
  )
}
