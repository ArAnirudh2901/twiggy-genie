'use client'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { BundlePrice } from '@/domain/offers'
import type { CartView } from '@/server/commerce'
import type { PlanDay } from '@/server/plan'
import { api, dishName, dishSize, rupees, type Me } from './api'
import { ClockIcon, FoodMark, Katori, Spice, Thinking } from './art'
import { Week } from './Week'

interface Item { id: string; name: string; price: number; veg_type: string; spice: number; eta: number; rating: number; course: string; light: boolean; bundle: BundlePrice | null }
interface Kitchen { id: string; name: string; cuisine: string; rating: number; km: number; kitchen: 'any' | 'no_meat' | 'pure_veg'; offer: string; dishes: Item[] }
interface Menu { kitchens: Kitchen[]; hidden: number; no_meat: number; pure_veg: number }
const DISH_FILTERS: [string, (d: Item) => boolean][] = [['Under ₹200', d => d.price <= 200], ['Within 30 min', d => d.eta <= 30], ['Light', d => d.light], ['Spicy', d => d.spice >= 3], ['Not spicy', d => d.spice <= 1], ['Something sweet', d => d.course === 'dessert']]
const KITCHEN_LABEL = { any: '', no_meat: 'No meat cooked here, uses egg', pure_veg: 'Fully vegetarian kitchen' }
const SHOWN = 3

export const Deal = ({ b }: { b: BundlePrice }) => <span className="deal"><b>{b.count} for {rupees(b.pay)}</b>, {rupees(b.each)} each</span>
/** The menu is asked for as soon as someone reaches for the tab, and kept until something that decides it changes. */
let held: { key: string; menu: Promise<Menu> } | null = null
export function fetchMenu(key: string): Promise<Menu> {
  if (held?.key === key) return held.menu
  const menu = api<Menu>('/api/browse'), mine = { key, menu }
  held = mine; menu.catch(() => { if (held === mine) held = null })
  return menu
}
export function Browse({ me, menuKey, onCart, onPlan, onOrder, onAdd, onFresh, children }: { me: Me; menuKey: string; onCart: (c: CartView) => void; onPlan: (p: PlanDay[]) => void; onOrder: (d: PlanDay) => void; onAdd: (d: { id: string; name: string; restaurant: string }, quantity: number) => Promise<string>; onFresh: () => Promise<unknown>; children: ReactNode }) {
  const [menu, setMenu] = useState<Menu | null>(null), [error, setError] = useState(''), [q, setQ] = useState(''), [on, setOn] = useState<string[]>([]), [kind, setKind] = useState<Kitchen['kitchen']>('any'), [open, setOpen] = useState<string[]>([]), [busy, setBusy] = useState(''), [note, setNote] = useState(''), [refused, setRefused] = useState<{ id: string; message: string } | null>(null)
  const load = useCallback(() => {
    let old = false
    setError(''); fetchMenu(menuKey).then(m => { if (!old) setMenu(m) }, e => { if (!old) setError((e as Error).message) })
    return () => { old = true }
  }, [menuKey])
  useEffect(load, [load])
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean), tests = DISH_FILTERS.filter(([l]) => on.includes(l)).map(([, f]) => f)
    return (menu?.kitchens ?? []).filter(k => kind === 'any' || k.kitchen === kind || k.kitchen === 'pure_veg').map(k => { const home = `${k.name} ${k.cuisine}`.toLowerCase(); return { ...k, dishes: k.dishes.filter(d => tests.every(t => t(d)) && words.every(w => home.includes(w) || d.name.toLowerCase().includes(w))) } }).filter(k => k.dishes.length)
  }, [menu, q, on, kind])
  const add = async (d: Item, restaurant: string, quantity: number) => {
    setBusy(d.id); setRefused(null); setNote('')
    try { setNote(await onAdd({ id: d.id, name: d.name, restaurant }, quantity)) } catch (e) { setRefused({ id: d.id, message: (e as Error).message }) }
    setBusy('')
  }
  // Ordering again fills an empty tiffin, so a tiffin with food in it stays as it is and a new chat takes the order.
  const again = async (id: string) => { setBusy(id); try { if (me.cart.items.length) await onFresh(); const r = await api<{ cart: CartView; skipped: string[] }>('/api/reorder', { order_id: id }); onCart(r.cart); setNote(r.skipped.length ? `Added, except ${r.skipped.join(', ')}.` : 'Your order is back in the tiffin.') } catch (e) { setNote((e as Error).message) } setBusy('') }
  const past = me.orders.filter((o, i, a) => o.status !== 'CANCELLED' && a.findIndex(x => JSON.stringify(x.items) === JSON.stringify(o.items)) === i).slice(0, 3), left = 5 - (me.stats.orders % 5), narrowed = !!q.trim() || on.length > 0 || kind !== 'any'
  const dish = (d: Item, kitchen: string) => {
    const mine = me.cart.items.find(i => i.dish_id === d.id)?.quantity ?? 0
    return (
      <li key={d.id}>
        <div className="dish-card">
          <Katori name={d.name} size={56} />
          <div><b><FoodMark type={d.veg_type} />{dishName(d.name)}</b><small>{[dishSize(d.name), kitchen].filter(Boolean).join(', ')}</small><span className="facts"><Spice level={d.spice} /><span><ClockIcon size={14} />{d.eta} min</span></span>{d.bundle && <button className="deal-add" disabled={busy === d.id} onClick={() => void add(d, kitchen, d.bundle!.count)} aria-label={`Add ${d.bundle.count} ${dishName(d.name)} from ${kitchen} for ${rupees(d.bundle.pay)} instead of ${rupees(d.bundle.instead)}`}><Deal b={d.bundle} /></button>}</div>
          <button className={`btn add${mine ? ' in' : ''}`} disabled={busy === d.id} onClick={() => void add(d, kitchen, 1)} aria-label={`Add ${d.name} from ${kitchen}, ${rupees(d.price)}`}><strong>{rupees(d.price)}</strong>{mine ? `${mine} added` : 'Add'}</button>
        </div>
        {refused?.id === d.id && <p className="refused error" role="alert">{refused.message}</p>}
      </li>
    )
  }
  return (
    <main className="browse">
      <div className="shelves">
        <div className="hello"><h1>Kitchens open in {me.user.city}</h1>{!me.chat.incognito && <p>{me.stats.saved > 0 && <>You have saved <b>{rupees(me.stats.saved)}</b> so far. </>}{left === 1 ? <>Your next order gets <b>₹75 off</b> from ₹199.</> : <>{left - 1} more {left === 2 ? 'order' : 'orders'}, then ₹75 off the one after.</>}</p>}</div>
        <div className="filters">
          <label><span className="sr">Search dishes, kitchens or cuisines</span><input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Dish, kitchen or cuisine" maxLength={60} /></label>
          <div className="chips" role="group" aria-label="Filters">
            {(['pure_veg', 'no_meat'] as const).map(k => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(kind === k ? 'any' : k)}>{k === 'pure_veg' ? 'Pure veg kitchens' : 'No-meat kitchens'}</button>)}
            {DISH_FILTERS.map(([l]) => <button key={l} className="chip" aria-pressed={on.includes(l)} onClick={() => setOn(on.includes(l) ? on.filter(x => x !== l) : [...on, l])}>{l}</button>)}
          </div>
        </div>
        {!narrowed && !me.chat.incognito && past.length > 0 && <section className="again" aria-label="Order again"><h2>Order again</h2><ul>{past.map(o => <li key={o.order_id}><button disabled={busy === o.order_id} onClick={() => void again(o.order_id)}><Katori name={o.items[0]!.name} size={46} /><span><b>{o.items.map(i => `${i.quantity > 1 ? `${i.quantity} × ` : ''}${dishName(i.name)}`).join(', ')}</b><small>{o.restaurant.name}, {rupees(o.total)} last time</small></span></button></li>)}</ul></section>}
        {!narrowed && !me.chat.incognito && <Week me={me} onPlan={onPlan} onAdd={onOrder} />}
        <p className="sr" role="status">{note || (menu ? `${list.length} kitchens` : '')}</p>
        {error ? <div className="none"><p className="error" role="alert">{error}</p><button className="btn quiet" onClick={load}>Try again</button></div> : !menu ? <Thinking label="Checking kitchens" />
          : !list.length ? <div className="none">{kind === 'pure_veg' && !menu.pure_veg || !menu.kitchens.length
            ? <><h2>No open kitchen in {me.user.city} is fully vegetarian</h2><p>{menu.no_meat ? `${menu.no_meat} cook no meat, but they do use egg.` : 'They all cook egg or meat too.'} Your own dishes still follow your diet.</p>{menu.no_meat > 0 && menu.kitchens.length > 0 && <button className="btn primary" onClick={() => setKind('no_meat')}>Show those {menu.no_meat}</button>}</>
            : <><h2>Nothing matches all of that</h2><p>Remove a filter to see more.</p></>}<button className="btn quiet" onClick={() => { setKind('any'); setOn([]); setQ('') }}>Clear filters</button></div>
          : list.map(k => { const all = open.includes(k.id), more = k.dishes.length - SHOWN; return (
            <section key={k.id} className="kitchen" aria-label={k.name}>
              <header><div><h2>{k.name}</h2><p>{k.cuisine}, rated {k.rating}, {k.km} km away</p>{KITCHEN_LABEL[k.kitchen] && <p>{KITCHEN_LABEL[k.kitchen]}</p>}</div><p className="offer">{k.offer}</p></header>
              <ul className="dishes">{(all ? k.dishes : k.dishes.slice(0, SHOWN)).map(d => dish(d, k.name))}</ul>
              {more > 0 && <button className="btn quiet" aria-expanded={all} onClick={() => setOpen(all ? open.filter(x => x !== k.id) : [...open, k.id])}>{all ? 'Show fewer' : `Show ${more} more`}</button>}
            </section>
          ) })}
        {menu && menu.hidden > 0 && <p className="fine">{menu.hidden} dishes are hidden because they break your food rules.</p>}
      </div>
      <div className="dock">{children}</div>
    </main>
  )
}
