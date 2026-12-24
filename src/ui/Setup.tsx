'use client'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { ALLERGENS, CITIES, DIETS, type Kitchen } from '@/domain/types'
import { ALLERGEN_LABEL, api, DIET_LABEL, type Me } from './api'
import { FoodMark, GoogleMark, Mark } from './art'

/** `guest`, `signup` and `login` are for a new visitor. `google` asks someone new, who just came back from Google, for their food rules. `keep` turns the guest who is here into an account, and `edit` changes a profile. */
export type Mode = 'guest' | 'google' | 'signup' | 'login' | 'keep' | 'edit'
const TITLE = { guest: 'What should Genie know about you?', google: 'What should Genie know about you?', signup: 'Sign up', login: 'Log in' }
const ACTION: Record<Mode, string> = { guest: 'Start ordering', google: 'Start ordering', signup: 'Sign up', login: 'Log in', keep: 'Sign up', edit: 'Save changes' }
const DIET_MARK: Record<string, string> = { veg: 'veg', jain: 'veg', eggetarian: 'egg', nonveg: 'nonveg' }
const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
export function Password({ label, name = 'password', fresh = false, google = false }: { label: string; name?: string; fresh?: boolean; google?: boolean }) {
  const id = useId(), [shown, setShown] = useState(false)
  return <div className="field"><label htmlFor={id}>{label}</label><div className="secret"><input id={id} name={name} type={shown ? 'text' : 'password'} required minLength={fresh ? 10 : 1} maxLength={200} autoComplete={fresh ? 'new-password' : 'current-password'} autoCapitalize="none" spellCheck={false} aria-describedby={fresh ? `${id}-hint` : undefined} /><button type="button" aria-pressed={shown} aria-label="Show password" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button></div>{fresh && <small id={`${id}-hint`}>At least 10 characters. Save it in your browser. {google ? 'If you forget it, only a Gmail or Google Workspace address can still get in, with the Google button.' : 'A forgotten password cannot be reset yet.'}</small>}</div>
}
export function ChangePassword({ email, google, onDone }: { email: string; google: boolean; onDone: () => void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setError(''); setBusy(true)
    const f = new FormData(e.currentTarget)
    try { await api('/api/auth/password', { current: String(f.get('current')), password: String(f.get('password')) }); onDone() } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  return <form className="setup" onSubmit={submit}><input type="email" autoComplete="username" value={email} readOnly hidden /><Password label="Current password" name="current" /><Password label="New password" fresh google={google} /><p className="fine">Every other browser and connected app is logged out.</p>{error && <p className="error" role="alert">{error}</p>}<button className="btn primary wide" disabled={busy}>Change password</button></form>
}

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
export function Setup({ mode, me, bare = false, google = false, problem = '', onMode, onDone }: { mode: Mode; me?: Me; bare?: boolean; google?: boolean; problem?: string; onMode?: (m: Mode) => void; onDone: (first?: Me) => void }) {
  const [error, setError] = useState(problem), [busy, setBusy] = useState(false), [pin, setPin] = useState<{ lat: number; lng: number } | null>(null), [pinNote, setPinNote] = useState('')
  const u = me?.user, account = mode === 'signup' || mode === 'edit' || mode === 'keep', rules = mode !== 'login' && mode !== 'keep', byEmail = mode === 'login' || mode === 'signup' || mode === 'keep'
  const others: Mode[] = mode === 'edit' ? [] : mode === 'google' ? ['guest'] : me ? [mode === 'keep' ? 'login' : 'keep'] : (['login', 'signup', 'guest'] as const).filter(m => m !== mode)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setError(''); setBusy(true)
    const f = new FormData(e.currentTarget), s = (k: string) => String(f.get(k) ?? '').trim()
    const chosen = rules || !u ? { ...readRules(f), city: s('city'), kitchen: s('kitchen') || 'any', budget: s('budget') ? Number(s('budget')) : null } : { diet: u.diet, allergens: u.allergens, city: u.city, kitchen: u.kitchen, budget: u.budget }
    const profile = { ...chosen, ...(pin ?? (u && u.city === chosen.city ? { lat: u.lat, lng: u.lng } : {})) }
    try {
      const enter = async (path: string, body: object) => { const m = await api<Me>(path, body); return m.chat ? m : undefined }
      let first: Me | undefined
      if (mode === 'login') first = await enter('/api/auth/login', { email: s('email'), password: String(f.get('password')) })
      else if (mode === 'guest' || mode === 'google') first = await enter(`/api/auth/${mode}`, profile)
      else if (mode === 'signup' || mode === 'keep') first = await enter('/api/auth/signup', { ...profile, name: s('name'), address: s('address'), email: s('email'), password: String(f.get('password')) })
      else await api('/api/me', { ...profile, name: s('name'), address: s('address') }, 'PUT')
      onDone(first)
    } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  const locate = () => { setPinNote('Finding you…'); navigator.geolocation.getCurrentPosition(p => { setPin({ lat: p.coords.latitude, lng: p.coords.longitude }); setPinNote('Location set. It is used only for delivery times.') }, () => setPinNote('Location is blocked in your browser. The city centre will be used.'), { timeout: 8000 }) }
  return (
    <form className="setup" onSubmit={submit}>
      {mode !== 'edit' && mode !== 'keep' && !me && !bare && <div className="setup-head"><Mark size={52} /><h1>{TITLE[mode]}</h1>{mode === 'google' && <p>Google knows your name and email, but not what you eat. This is the last step.</p>}{(mode === 'guest' || mode === 'google') && <p>Genie follows these on every order. You can change them later.</p>}</div>}
      {mode === 'keep' && <p>Your chats, orders and tiffin stay as they are, and you can log in on any device.</p>}
      {me && mode === 'login' && <p className="warn">The chats and orders you made as a guest stay behind when you log in. To keep them, sign up instead.</p>}
      {others.length > 0 && <p className="switch">{others.map(m => <button key={m} type="button" onClick={() => onMode?.(m)}>{m === 'login' ? 'Log in' : m === 'guest' ? 'Order as a guest' : 'Sign up'}</button>)}</p>}
      {google && byEmail && <><a className="google" href={`/api/auth/google${mode === 'keep' ? '?way=keep' : ''}`}><GoogleMark />Continue with Google</a>{error && problem === error && <p className="error" role="alert">{error}</p>}<p className="or">or use your email</p></>}
      {rules && <FoodRulesFields diet={u?.diet} allergens={u?.allergens} />}
      {rules && <fieldset className="field"><legend>Which kitchens are fine?</legend><div className="picks">{KITCHEN_CHOICES.map(([k, label]) => <label key={k} className="pick"><input type="radio" name="kitchen" value={k} defaultChecked={k === (u?.kitchen ?? 'any')} /><span>{label}</span></label>)}</div><small>Judged from each kitchen’s whole menu. Very few cook no meat, and some cities have none.</small></fieldset>}
      {rules && <div className="pair"><Field label="City"><select name="city" defaultValue={u?.city ?? startCity()}>{CITIES.map(c => <option key={c}>{c}</option>)}</select></Field><Field label="Usual budget (₹)" hint="Optional. Genie asks twice above it."><input name="budget" type="number" inputMode="numeric" min={1} max={100000} defaultValue={u?.budget ?? ''} /></Field></div>}
      {account && <><Field label="Name"><input name="name" required maxLength={60} autoComplete="name" defaultValue={u?.name === 'Guest' ? '' : u?.name} /></Field><Field label="Delivery address"><textarea name="address" required minLength={5} maxLength={200} rows={2} autoComplete="street-address" defaultValue={u?.address} /></Field>
        <div className="locate"><button type="button" className="btn quiet" onClick={locate}>Use my location</button><small role="status">{pinNote}</small></div></>}
      {byEmail && <><Field label="Email"><input name="email" type="email" required maxLength={200} autoComplete={mode === 'login' ? 'username' : 'email'} /></Field><Password label="Password" fresh={mode !== 'login'} google={google} /></>}
      {error && !(google && byEmail && problem === error) && <p className="error" role="alert">{error}</p>}
      <button className="btn primary wide" disabled={busy}>{ACTION[mode]}</button>
    </form>
  )
}
