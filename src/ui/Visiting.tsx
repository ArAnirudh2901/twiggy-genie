'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { cityAt } from '@/domain/geo'
import { CITIES, type City } from '@/domain/types'
import type { Me } from './api'
import { Mark } from './art'
import { Carrier } from './Carrier'
import { BILL, CITY, keep, recall, remember, WANT } from './session'
import { Setup, type Mode } from './Setup'
import { Sheet } from './Sheet'
import { Shop, type DishPick } from './Shop'
import { nearMe } from './Spot'
import { Tabs, type View } from './Tabs'

const TITLE: Partial<Record<Mode, string>> = { guest: 'First, what do you eat?', login: 'Log in', signup: 'Sign up' }
export interface Wanted extends DishPick { quantity: number }

export function Visiting({ google, onView, onIn, onAsk }: { google: boolean; onView: (v: View) => void; onIn: (first?: Me) => void; onAsk: (text: string) => void }) {
  const [city, setCity] = useState<City>(CITIES[0]), [mode, setMode] = useState<Mode | null>(null), [asked, setAsked] = useState('')
  useEffect(() => {
    let here = true; const picked = CITIES.find(c => c === recall(CITY))
    if (picked) setCity(picked); else nearMe().then(at => { const found = cityAt(at); if (here && found && !recall(CITY)) { setCity(found); remember(CITY, found) } }, () => {})
    return () => { here = false }
  }, [])
  const choose = (c: City) => { setCity(c); remember(CITY, c) }, enter = (m: Mode, name = '') => { keep(CITY, city); setAsked(name); setMode(m) }
  const want = async (d: DishPick, quantity: number) => { const w: Wanted = { ...d, quantity }; keep(WANT, JSON.stringify(w)); enter('guest', d.name); return '' }
  return (
    <div className="app shop">
      <header className="bar"><Link href="/" prefetch={false} className="brand"><Mark size={34} /><span>Twiggy</span></Link><Tabs view="menu" onView={onView} /><div className="enter"><button className="btn" onClick={() => enter('login')}>Log in</button><button className="btn" onClick={() => enter('signup')}>Sign up</button></div></header>
      <Shop key={city} me={null} cart={null} menuKey={`open ${city}`} path={`/api/menu/${city}`} onSet={want} onAsk={onAsk} onCity={choose}
        city={<select aria-label="City" value={city} onChange={e => choose(e.target.value as City)}>{CITIES.map(c => <option key={c}>{c}</option>)}</select>}
        top={<p className="rules-first">This is every dish, for every diet. <button className="undo" onClick={() => enter('guest')}>Show only what I eat</button></p>} />
      <aside className="side" aria-label="Your tiffin"><div className="tiffin"><Carrier state="open"><div className="tier word faint">Your tiffin is empty</div></Carrier><p>Add a dish to start. You need an account only to place the order.</p></div></aside>
      {mode && <Sheet title={TITLE[mode] ?? 'Sign up'} onClose={() => { keep(WANT, null); keep(BILL, null); setMode(null) }}>{mode === 'guest' && <p>{asked ? `${asked} goes into your tiffin next, and anything that breaks your rules stays off the menu.` : 'Anything that breaks your rules stays off the menu.'}</p>}<Setup key={mode} mode={mode} go={asked ? 'Add it to my tiffin' : 'Show my menu'} bare google={google} onMode={setMode} onDone={onIn} /></Sheet>}
    </div>
  )
}
