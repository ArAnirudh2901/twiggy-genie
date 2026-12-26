'use client'
import { Fragment, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { shelfPath, shelfWord, SHELVES } from '@/domain/shelves'
import type { City } from '@/domain/types'
import type { CartView } from '@/server/commerce'
import type { PlanDay } from '@/server/plan'
import { SmallPrint } from './SmallPrint'
import { dishName, dishSize, rupees, type Me, type Verdict } from './api'
import { ClockIcon, FoodMark, HeartIcon, Katori, MinusIcon, PlusIcon, Spice, Thinking } from './art'
import { fetchMenu, type Item, type Kitchen, type Menu } from './menu'
import { Deal } from './Tiffin'
import { Week } from './Week'

const LOVED = 'Loved', PAGE = 24, MOST = 20
const TESTS: [string, (d: Item) => boolean][] = [['Vegetarian', d => d.veg_type === 'veg'], ['Under ₹200', d => d.price <= 200], ['Within 30 min', d => d.eta <= 30], ['Light', d => d.light], ['Spicy', d => d.spice >= 3], ['Not spicy', d => d.spice <= 1]]
const SORTS = {
  best: ['Best rated', (a: Item, b: Item) => b.rating - a.rating || a.price - b.price], price: ['Lowest price', (a: Item, b: Item) => a.price - b.price || b.rating - a.rating], fast: ['Fastest', (a: Item, b: Item) => a.eta - b.eta || b.rating - a.rating],
} as const
type Sort = keyof typeof SORTS
const KITCHEN_LABEL = { any: '', no_meat: 'No meat cooked here, uses egg', pure_veg: 'Fully vegetarian kitchen' }
const WIDE = '(min-width: 901px)', watchWide = (f: () => void) => { const m = matchMedia(WIDE); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }
export interface DishPick { id: string; name: string; restaurant: string }
const aisleHere = () => { const name = new URLSearchParams(location.search).get('for'); return SHELVES.some(s => s.name === name) ? name! : '' }
interface Goal { pick: DishPick; quantity: number }

export function Shop({ me, cart, city, menuKey, path, onSet, onAsk, onCity, onAgain, onTaste, onPlan, onTonight, top, children }: {
  me: Me | null; cart: CartView | null; city: ReactNode; menuKey: string; path?: string; top?: ReactNode; children?: ReactNode
  onSet: (d: DishPick, quantity: number) => Promise<string>; onAsk: (text: string) => void; onCity?: (c: City) => void; onAgain?: (id: string) => Promise<string>; onTaste?: (dish: string, verdict: Verdict | null) => Promise<void>; onPlan?: (p: PlanDay[]) => void; onTonight?: (d: PlanDay) => void
}) {
  const [menu, setMenu] = useState<Menu | null>(null), [error, setError] = useState(''), [typed, setQ] = useState(''), q = useDeferredValue(typed), [aisle, setAisle] = useState(() => aisleHere()), [sort, setSort] = useState<Sort>('best'), [on, setOn] = useState<string[]>([]), [kind, setKind] = useState<Kitchen['kitchen']>('any')
  const [open, setOpen] = useState<string[]>([]), [limit, setLimit] = useState({ of: '', n: PAGE }), [busy, setBusy] = useState(''), [note, setNote] = useState(''), [refused, setRefused] = useState<{ id: string; message: string } | null>(null)
  const wide = useSyncExternalStore(watchWide, () => matchMedia(WIDE).matches, () => true), few = wide ? 6 : 3
  const load = useCallback(() => {
    let old = false
    setError(''); fetchMenu(menuKey, path).then(m => { if (!old) setMenu(m) }, e => { if (!old) setError((e as Error).message) })
    return () => { old = true }
  }, [menuKey, path])
  useEffect(load, [load])

  const loved = me?.user.loved, disliked = me?.user.disliked, incognito = !!me?.chat.incognito
  const all = useMemo(() => (menu?.kitchens ?? []).flatMap(k => k.dishes), [menu]), aisles = useMemo(() => SHELVES.filter(s => all.some(d => s.has.test(d.name))), [all]), mixed = all.some(d => d.veg_type !== 'veg')
  const { kitchens, dishes, flat } = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean).map(w => (w.length > 3 ? w.replace(/s$/, '') : w)), tests = TESTS.filter(([l]) => on.includes(l)).map(([, f]) => f), shelf = SHELVES.find(s => s.name === aisle), last = (d: Item) => Number(!!disliked?.includes(d.id))
    if (on.includes(LOVED)) tests.push(d => !!loved?.includes(d.id))
    if (shelf) tests.push(d => shelf.has.test(d.name))
    const kitchens = (menu?.kitchens ?? []).filter(k => kind === 'any' || k.kitchen === kind || k.kitchen === 'pure_veg').map(k => { const home = `${k.name} ${k.cuisine}`.toLowerCase(); return { ...k, dishes: k.dishes.filter(d => tests.every(t => t(d)) && words.every(w => home.includes(w) || d.name.toLowerCase().includes(w))).sort((a, b) => last(a) - last(b)) } }).filter(k => k.dishes.length)
    const byName = kitchens.some(k => words.every(w => k.name.toLowerCase().includes(w))), flat = !!shelf || sort !== 'best' || on.length > 0 || (words.length > 0 && !byName)
    return { kitchens, flat, dishes: flat ? kitchens.flatMap(k => k.dishes.map(d => ({ d, k }))).sort((a, b) => last(a.d) - last(b.d) || SORTS[sort][1](a.d, b.d)) : [] }
  }, [menu, q, aisle, sort, on, kind, loved, disliked])
  const key = [q, aisle, sort, kind, ...on].join('|'), shown = limit.of === key ? limit.n : PAGE, narrowed = flat || !!q.trim() || kind !== 'any'
  const walk = (name: string) => { setAisle(name); history.replaceState(null, '', name ? shelfPath(name) : location.pathname) }
  // On a phone the dishes of a shelf start below the screen, so a pick would look as if nothing happened.
  const strip = useRef<HTMLDivElement>(null), ready = !!menu
  useEffect(() => { if (aisle && ready && !wide) strip.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }) }, [aisle, ready, wide])
  const clear = () => { setKind('any'); setOn([]); setQ(''); walk(''); setSort('best') }, flip = (l: string) => setOn(on.includes(l) ? on.filter(x => x !== l) : [...on, l])

  // Quick taps count at once and are sent one after the other, so the last number always wins.
  const goals = useRef(new Map<string, Goal>()), sending = useRef(false), send = useRef(onSet), [wanted, setWanted] = useState<ReadonlyMap<string, Goal>>(new Map())
  send.current = onSet
  const change = async (pick: DishPick, quantity: number) => {
    const show = () => setWanted(new Map(goals.current))
    goals.current.set(pick.id, { pick, quantity }); setRefused(null); setNote(''); show()
    if (sending.current) return
    sending.current = true
    for (let next = goals.current.values().next().value; next; next = goals.current.values().next().value) {
      const goal = next
      try { setNote(await send.current(goal.pick, goal.quantity)) } catch (e) { setRefused({ id: goal.pick.id, message: (e as Error).message }) }
      if (goals.current.get(goal.pick.id) === goal) goals.current.delete(goal.pick.id)
      show()
    }
    sending.current = false
    requestAnimationFrame(() => { if (document.activeElement === document.body) document.getElementById(`count-${pick.id}`)?.focus({ preventScroll: true }) })
  }
  const again = async (id: string) => { setBusy(id); try { setNote(await onAgain!(id)) } catch (e) { setNote((e as Error).message) } setBusy('') }
  const taste = async (id: string, v: Verdict | null) => { setRefused(null); try { await onTaste!(id, v) } catch (e) { setRefused({ id, message: (e as Error).message }) } }

  const dish = (d: Item, k: Kitchen) => {
    const line = cart?.restaurant?.id === k.id ? (cart.items.find(i => i.dish_id === d.id) ?? cart.items.find(i => i.name === d.name && i.unit_price === d.price && i.spice_level === d.spice)) : undefined
    const id = line?.dish_id ?? d.id, pick = { id, name: d.name, restaurant: k.name }, n = wanted.get(id)?.quantity ?? line?.quantity ?? 0, love = !!loved?.includes(d.id), never = !!disliked?.includes(d.id), name = dishName(d.name)
    return (
      <li key={d.id}>
        <div className={`dish-card${never ? ' never' : ''}`}>
          <Katori name={d.name} size={56} />
          <div>
            <b><FoodMark type={d.veg_type} />{name}</b><small>{[dishSize(d.name), k.name].filter(Boolean).join(', ')}</small>
            <span className="facts"><Spice level={d.spice} /><span><ClockIcon size={14} />{d.eta} min</span><span><span className="sr">rated</span>{d.rating}<span aria-hidden="true">★</span></span>{onTaste && <button className="heart" aria-pressed={love} aria-label={`Love ${name} from ${k.name}`} onClick={() => void taste(d.id, love ? null : 'loved')}><HeartIcon size={18} /></button>}</span>
            {never && <small>You said not again. <button className="undo" onClick={() => void taste(d.id, null)}>Undo</button></small>}
            {!never && d.bundle && n + d.bundle.count <= MOST && <button className="deal-add" onClick={() => void change(pick, n + d.bundle!.count)} aria-label={`Add ${d.bundle.count} ${name} from ${k.name} for ${rupees(d.bundle.pay)} instead of ${rupees(d.bundle.instead)}`}><Deal b={d.bundle} /></button>}
          </div>
          {n ? <div className="count"><strong>{rupees(d.price)}</strong><div className="stepper" role="group" aria-label={`Quantity of ${d.name} from ${k.name}`}><button onClick={() => void change(pick, n - 1)} aria-label={n === 1 ? `Remove ${d.name}` : `One less ${d.name}`}><MinusIcon size={16} /></button><output>{n}</output><button id={`count-${id}`} disabled={n >= MOST} onClick={() => void change(pick, n + 1)} aria-label={`One more ${d.name}`}><PlusIcon size={16} /></button></div></div>
            : <button id={`count-${id}`} className="btn add" onClick={() => void change(pick, 1)} aria-label={`Add ${d.name} from ${k.name}, ${rupees(d.price)}`}><strong>{rupees(d.price)}</strong>Add</button>}
        </div>
        {refused?.id === id && <p className="refused error" role="alert">{refused.message}</p>}
      </li>
    )
  }
  const past = (incognito ? [] : (me?.orders ?? [])).filter((o, i, a) => o.status !== 'CANCELLED' && a.findIndex(x => JSON.stringify(x.items) === JSON.stringify(o.items)) === i).slice(0, 3), left = 5 - ((me?.stats.orders ?? 0) % 5)
  const week = me && onPlan && onTonight && !!me.user.email && !incognito && !narrowed ? <Week me={me} onPlan={onPlan} onAdd={onTonight} /> : null, planned = !!me?.plan.length
  const nothing = () => {
    if (menu && (!menu.kitchens.length || (kind === 'pure_veg' && !menu.pure_veg))) return <><h2>No open kitchen here is fully vegetarian</h2><p>{menu.no_meat ? `${menu.no_meat} cook no meat, but they do use egg.` : 'They all cook egg or meat too.'}{me && ' Your own dishes still follow your diet.'}</p>{menu.no_meat > 0 && menu.kitchens.length > 0 && <button className="btn primary" onClick={() => setKind('no_meat')}>Show those {menu.no_meat}</button>}</>
    const text = q.trim(), away = menu?.elsewhere[aisle]
    if (menu && aisle && !text && !aisles.some(s => s.name === aisle)) return <><h2>No {shelfWord(aisle)} {away ? '' : 'for you '}in {menu.city} now</h2>{away?.length ? <><p>{onCity ? 'These cities have it.' : `You can get it in ${away.join(', ')}.`}</p>{onCity && <div className="chips">{away.map(c => <button key={c} className="chip" onClick={() => onCity(c)}>{c}</button>)}</div>}</> : <p>{away ? 'Pick another kind of food.' : 'Your food rules hide the dishes here that have it.'}</p>}</>
    return <><h2>{text ? `No “${text}” on this menu` : 'Nothing matches all of that'}</h2><p>{text ? 'Genie can tell you which city has it, or find the closest dish.' : 'Remove a filter to see more.'}</p>{text && <button className="btn primary" onClick={() => onAsk(text)}>Ask Genie for {text}</button>}</>
  }
  return (
    <main className="browse">
      <div className="shelves">
        <div className="hello"><h1>Open now in {city}</h1>{me && !incognito && !!me.user.email && <p>{me.stats.saved > 0 && <>You have saved <b>{rupees(me.stats.saved)}</b> so far. </>}{left === 1 ? <>Your next order gets <b>₹75 off</b> from ₹199.</> : <>{left - 1} more {left === 2 ? 'order' : 'orders'}, then ₹75 off the one after.</>}</p>}{!me?.user.pinned && <p>Times are from the city centre until you add your address.</p>}</div>
        {top}
        <div className="filters">
          <div className="seek"><label><span className="sr">Search dishes, kitchens or cuisines</span><input type="search" value={typed} onChange={e => setQ(e.target.value)} placeholder="Search the menu" maxLength={60} /></label><label><span className="sr">Sort dishes</span><select value={sort} onChange={e => setSort(e.target.value as Sort)}>{(Object.keys(SORTS) as Sort[]).map(s => <option key={s} value={s}>{SORTS[s][0]}</option>)}</select></label></div>
          <div className="chips" role="group" aria-label="Filters">
            {(['pure_veg', 'no_meat'] as const).map(k => <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(kind === k ? 'any' : k)}>{k === 'pure_veg' ? 'Pure veg kitchens' : 'No-meat kitchens'}</button>)}
            {!!loved?.length && <button className="chip" aria-pressed={on.includes(LOVED)} onClick={() => flip(LOVED)}>{LOVED}</button>}
            {TESTS.filter(([l]) => l !== 'Vegetarian' || mixed).map(([l]) => <button key={l} className="chip" aria-pressed={on.includes(l)} onClick={() => flip(l)}>{l}</button>)}
          </div>
        </div>
        {aisles.length > 1 && <div ref={strip} className="aisles" role="group" aria-label="Kinds of food">{aisles.map(s => <button key={s.name} aria-pressed={aisle === s.name} onClick={() => walk(aisle === s.name ? '' : s.name)}><Katori name={s.picture} size={56} /><span>{s.name}</span></button>)}</div>}
        {!narrowed && menu && past.length > 0 && onAgain && <section className="again" aria-label="Order again"><h2>Order again</h2><ul>{past.map(o => <li key={o.order_id}><button disabled={busy === o.order_id} onClick={() => void again(o.order_id)}><Katori name={o.items[0]!.name} size={46} /><span><b>{o.items.map(i => `${i.quantity > 1 ? `${i.quantity} × ` : ''}${dishName(i.name)}`).join(', ')}</b><small>{o.restaurant.name}, {rupees(o.total)} last time</small></span></button></li>)}</ul></section>}
        {planned && week}
        <p className="sr" role="status">{note || (menu ? (flat ? `${dishes.length} dishes` : `${kitchens.length} kitchens`) : '')}</p>
        {error ? <div className="none"><p className="error" role="alert">{error}</p><button className="btn quiet" onClick={load}>Try again</button></div> : !menu ? <Thinking label="Checking kitchens" />
          : !kitchens.length ? <div className="none">{nothing()}<button className="btn quiet" onClick={clear}>Clear filters</button></div>
          : flat ? <section className="found-dishes" aria-label="Dishes">
              <div className="tally"><h2>{dishes.length} {dishes.length === 1 ? 'dish' : 'dishes'}{aisle && `, ${shelfWord(aisle)}`}</h2><button className="undo" onClick={clear}>Clear filters</button></div>
              <ul className="dishes">{dishes.slice(0, shown).map(({ d, k }) => dish(d, k))}</ul>
              {dishes.length > shown && <button className="btn quiet" onClick={() => setLimit({ of: key, n: shown + PAGE })}>Show {Math.min(PAGE, dishes.length - shown)} more</button>}
            </section>
          : kitchens.map((k, i) => { const whole = open.includes(k.id), more = k.dishes.length - few; return (
            <Fragment key={k.id}>
              <section className="kitchen" aria-label={k.name}>
                <header><div><h2>{k.name}</h2><p>{k.cuisine}, rated {k.rating}, {k.km} km away</p>{KITCHEN_LABEL[k.kitchen] && <p>{KITCHEN_LABEL[k.kitchen]}</p>}</div><p className="offer">{k.offer}</p></header>
                <ul className="dishes">{(whole ? k.dishes : k.dishes.slice(0, few)).map(d => dish(d, k))}</ul>
                {more > 0 && <button className="btn quiet" aria-expanded={whole} onClick={() => setOpen(whole ? open.filter(x => x !== k.id) : [...open, k.id])}>{whole ? 'Show fewer' : `Show ${more} more`}</button>}
              </section>
              {!planned && i === Math.min(2, kitchens.length - 1) && week}
            </Fragment>
          ) })}
        {me && menu && menu.hidden > 0 && <p className="fine">{menu.hidden} dishes are hidden because they break your food rules.</p>}
        <SmallPrint />
      </div>
      <div className="dock">{children}</div>
    </main>
  )
}
