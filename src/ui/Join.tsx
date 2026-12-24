'use client'
import Link from 'next/link'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ALLERGEN_LABEL, api, scope, dishSize, dishName, rupees } from './api'
import { FoodMark, Katori, Mark, Spice, Thinking } from './art'
import { FoodRulesFields, readRules } from './Setup'

interface Group { host: string; restaurant: { name: string; cuisine: string }; items: { dish_id: string; name: string; quantity: number; added_by: string | null; mine: boolean }[]; menu: { id: string; name: string; price: number; veg_type: string; jain: boolean; spice_level: number; allergens: string[] }[] }
interface Guest { name: string; diet: string; allergens: string[] }
const allowed = (d: Group['menu'][number], g: Guest) => !d.allergens.some(a => g.allergens.includes(a)) && (g.diet === 'nonveg' || (g.diet === 'eggetarian' ? d.veg_type !== 'nonveg' : d.veg_type === 'veg' && (g.diet !== 'jain' || d.jain)))
/** Proves to the server which dishes this browser added. Nobody else is ever shown it. */
function friend(): string {
  const key = 'twiggy-friend'
  try { const old = localStorage.getItem(key); if (old) return old } catch { /* private mode */ }
  const id = crypto.randomUUID()
  try { localStorage.setItem(key, id) } catch { /* private mode */ }
  return id
}
export function Join({ token }: { token: string }) {
  const [group, setGroup] = useState<Group | null>(null), [guest, setGuest] = useState<Guest | null>(null), [error, setError] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState('')
  const load = useCallback(() => api<Group>(`/api/group/${token}`).then(g => { setGroup(g); setError('') }, e => setError(e.message)), [token])
  useEffect(() => { scope.friend = friend(); void load(); const t = setInterval(() => { if (!document.hidden) void load() }, 6000); return () => clearInterval(t) }, [load])
  if (error && !guest) return <main className="gate"><div className="setup"><Mark size={52} /><p className="error" role="alert">{error}</p><Link href="/genie" className="btn primary">Order for yourself</Link></div></main>
  if (!group) return <main className="gate"><Thinking label="Opening the group order" /></main>
  if (!guest) return <main className="gate"><form className="setup" onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); setGuest({ name: String(f.get('name')).trim(), ...readRules(f) }) }}><div className="setup-head"><Mark size={52} /><h1>{group.host} is ordering from {group.restaurant.name}</h1><p>Add your dishes. {group.host} sees them straight away and pays.</p></div><label className="field"><span>Your name</span><input name="name" required maxLength={40} autoComplete="given-name" /></label><FoodRulesFields /><button className="btn primary wide">See the menu</button></form></main>
  const pick = async (id: string, name: string, quantity: number) => { setBusy(id); setNote(''); try { setGroup(await api<Group>(`/api/group/${token}`, { dish_id: id, quantity, ...guest })); setNote(quantity ? `${dishName(name)} is in the tiffin.` : `${dishName(name)} removed.`) } catch (e) { setNote((e as Error).message) } setBusy('') }
  const menu = group.menu.filter(d => allowed(d, guest)), hidden = group.menu.length - menu.length
  return (
    <main className="join">
      <header><Mark size={40} /><div><h1>{group.restaurant.name}</h1><p>{menu.length} {menu.length === 1 ? 'dish fits' : 'dishes fit'} you{hidden ? `, ${hidden} hidden` : ''}{guest.allergens.length ? `. No ${guest.allergens.map(a => (ALLERGEN_LABEL[a] ?? a).toLowerCase()).join(', ')}` : ''}</p></div></header>
      <p className="join-note" role="status">{note || (group.items.length ? `In the tiffin: ${group.items.map(i => `${i.quantity} × ${dishName(i.name)}${i.added_by ? ` (${i.added_by})` : ''}`).join(', ')}` : 'Nothing added yet.')}</p>
      <ul className="dishes">{menu.map(d => { const mine = group.items.find(i => i.dish_id === d.id && i.mine); return <li key={d.id} className="dish-card"><Katori name={d.name} size={64} /><div><b><FoodMark type={d.veg_type} />{dishName(d.name)}</b>{dishSize(d.name) && <small>{dishSize(d.name)}</small>}<span className="facts"><Spice level={d.spice_level} /></span></div><button className={`btn add${mine ? ' in' : ''}`} disabled={busy === d.id} onClick={() => void pick(d.id, d.name, mine ? 0 : 1)}><strong>{rupees(d.price)}</strong>{mine ? 'Remove' : 'Add'}</button></li> })}</ul>
    </main>
  )
}
