'use client'
import { useState, type FormEvent, type ReactNode } from 'react'
import { ALLERGENS, CITIES, DIETS, type Kitchen } from '@/domain/types'
import { ALLERGEN_LABEL, api, DIET_LABEL, type Me } from './api'
import { FoodMark, Mark } from './art'

type Mode = 'guest' | 'signup' | 'login' | 'edit'
const DIET_MARK: Record<string, string> = { veg: 'veg', jain: 'veg', eggetarian: 'egg', nonveg: 'nonveg' }
const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>

export function FoodRulesFields({ diet, allergens }: { diet?: string; allergens?: string[] }) {
  const others = (allergens ?? []).filter(a => !(ALLERGENS as readonly string[]).includes(a)).join(', ')
  return (
    <>
      <fieldset className="field"><legend>What do you eat?</legend><div className="picks">{DIETS.map(d => <label key={d} className="pick"><input type="radio" name="diet" value={d} defaultChecked={d === (diet ?? 'veg')} /><span><FoodMark type={DIET_MARK[d]!} />{DIET_LABEL[d]}</span></label>)}</div></fieldset>
      <fieldset className="field"><legend>Anything to keep out?</legend><div className="picks">{ALLERGENS.map(a => <label key={a} className="pick"><input type="checkbox" name="allergen" value={a} defaultChecked={allergens?.includes(a)} /><span>{ALLERGEN_LABEL[a]}</span></label>)}</div>
        <input name="other" defaultValue={others} placeholder="Something else, such as mustard" aria-label="Other things to avoid" maxLength={60} /></fieldset>
    </>
  )
}
const KITCHEN_CHOICES: [Kitchen, string][] = [['any', 'Any kitchen'], ['no_meat', 'No meat cooked there'], ['pure_veg', 'Fully vegetarian only']]
export const readRules = (f: FormData) => ({ diet: String(f.get('diet')), allergens: [...f.getAll('allergen').map(String), ...String(f.get('other') ?? '').split(',').map(s => s.trim()).filter(Boolean)] })

/** The city a visitor already chose on the landing page. */
const startCity = () => { try { const c = sessionStorage.getItem('twiggy-city'); return CITIES.find(x => x === c) ?? CITIES[0] } catch { return CITIES[0] } }
export function Setup({ mode: initial, me, onDone }: { mode: Mode; me?: Me; onDone: (first?: Me) => void }) {
  const [mode, setMode] = useState(initial), [error, setError] = useState(''), [busy, setBusy] = useState(false), [pin, setPin] = useState<{ lat: number; lng: number } | null>(null), [pinNote, setPinNote] = useState('')
  const u = me?.user, account = mode === 'signup' || mode === 'edit'
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setError(''); setBusy(true)
    const f = new FormData(e.currentTarget), s = (k: string) => String(f.get(k) ?? '').trim()
    const profile = { ...readRules(f), city: s('city'), kitchen: s('kitchen') || 'any', budget: s('budget') ? Number(s('budget')) : null, ...(pin ?? (u && u.city === s('city') ? { lat: u.lat, lng: u.lng } : {})) }
    try {
      const enter = async (path: string, body: object) => { const m = await api<Me>(path, body); return m.chat ? m : undefined }
      let first: Me | undefined
      if (mode === 'login') first = await enter('/api/auth/login', { email: s('email'), password: String(f.get('password')) })
      else if (mode === 'guest') first = await enter('/api/auth/guest', profile)
      else if (mode === 'signup') first = await enter('/api/auth/signup', { ...profile, name: s('name'), address: s('address'), email: s('email'), password: String(f.get('password')) })
      else await api('/api/me', { ...profile, name: s('name'), address: s('address') }, 'PUT')
      onDone(first)
    } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  const locate = () => { setPinNote('Finding you…'); navigator.geolocation.getCurrentPosition(p => { setPin({ lat: p.coords.latitude, lng: p.coords.longitude }); setPinNote('Location set. It is used only for delivery times.') }, () => setPinNote('Location is blocked in your browser. The city centre will be used.'), { timeout: 8000 }) }
  return (
    <form className="setup" onSubmit={submit} key={mode}>
      {mode !== 'edit' && <div className="setup-head"><Mark size={52} /><h1>{mode === 'login' ? 'Log in' : mode === 'signup' ? 'Create your account' : 'What should Genie know about you?'}</h1>{mode === 'guest' && <p>Genie follows these on every order. You can change them later.</p>}</div>}
      {mode === 'login' ? null : <FoodRulesFields diet={u?.diet} allergens={u?.allergens} />}
      {mode !== 'login' && <fieldset className="field"><legend>Which kitchens are fine?</legend><div className="picks">{KITCHEN_CHOICES.map(([k, label]) => <label key={k} className="pick"><input type="radio" name="kitchen" value={k} defaultChecked={k === (u?.kitchen ?? 'any')} /><span>{label}</span></label>)}</div><small>Judged from each kitchen’s whole menu. Very few cook no meat, and some cities have none.</small></fieldset>}
      {mode !== 'login' && <div className="pair"><Field label="City"><select name="city" defaultValue={u?.city ?? startCity()}>{CITIES.map(c => <option key={c}>{c}</option>)}</select></Field><Field label="Usual budget (₹)" hint="Optional. Genie asks twice above it."><input name="budget" type="number" inputMode="numeric" min={1} max={100000} defaultValue={u?.budget ?? ''} /></Field></div>}
      {account && <><Field label="Name"><input name="name" required maxLength={60} autoComplete="name" defaultValue={u?.name === 'Guest' ? '' : u?.name} /></Field><Field label="Delivery address"><textarea name="address" required minLength={5} maxLength={200} rows={2} autoComplete="street-address" defaultValue={u?.address} /></Field>
        <div className="locate"><button type="button" className="btn quiet" onClick={locate}>Use my location</button><small role="status">{pinNote}</small></div></>}
      {(mode === 'signup' || mode === 'login') && <><Field label="Email"><input name="email" type="email" required autoComplete="email" /></Field><Field label="Password" hint={mode === 'signup' ? 'At least 10 characters.' : undefined}><input name="password" type="password" required minLength={mode === 'signup' ? 10 : 1} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} /></Field></>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary wide" disabled={busy}>{mode === 'guest' ? 'Start ordering' : mode === 'signup' ? 'Create account' : mode === 'login' ? 'Log in' : 'Save changes'}</button>
      {mode !== 'edit' && <p className="switch">{mode !== 'guest' && <button type="button" onClick={() => { setMode('guest'); setError('') }}>Continue without an account</button>}{mode !== 'signup' && <button type="button" onClick={() => { setMode('signup'); setError('') }}>Create an account</button>}{mode !== 'login' && <button type="button" onClick={() => { setMode('login'); setError('') }}>Log in</button>}</p>}
    </form>
  )
}
