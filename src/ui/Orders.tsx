'use client'
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import type { PastOrders } from '@/server/account'
import type { OrderView } from '@/server/commerce'
import { SmallPrint } from './SmallPrint'
import { api, dishName, isLive, rupees, STAGES, type Me, type Verdict } from './api'
import { HeartIcon, Katori, NeverIcon, Thinking } from './art'
import { invoicePath } from './Invoice'
import { Steps } from './Tiffin'

type Past = PastOrders['orders'][number]
const monthOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }), dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const state = (o: Past) => (o.status === 'DELIVERED' ? '' : o.status === 'CANCELLED' ? 'Cancelled' : (STAGES.find(([s]) => s === o.status)?.[1] ?? ''))

export function Orders({ me, onAgain, onTaste, onAsk, onMenu, onFollow, children }: { onMenu: () => void; onFollow: (o: OrderView) => void; me: Me; onAgain: (id: string) => Promise<string>; onTaste: (dish: string, verdict: Verdict | null) => Promise<void>; onAsk: () => void; children: ReactNode }) {
  const [list, setList] = useState<Past[] | null>(null), [month, setMonth] = useState<PastOrders['month'] | null>(null), [more, setMore] = useState(false), [open, setOpen] = useState(''), [busy, setBusy] = useState(''), [error, setError] = useState(''), [note, setNote] = useState(''), [lost, setLost] = useState('')
  const newest = me.chat.incognito ? '' : me.orders.map(o => `${o.order_id}${o.status === 'CANCELLED'}`).join()
  const load = useCallback(async (before?: string) => {
    setError(''); setBusy('more')
    try { const p = await api<PastOrders>(`/api/orders${before ? `?before=${before}` : ''}`); setList(was => (before ? [...(was ?? []), ...p.orders] : p.orders)); setMonth(p.month); setMore(p.more) } catch (e) { setError((e as Error).message) }
    setBusy('')
  }, [])
  useEffect(() => { void load() }, [load, newest])
  const act = async (key: string, work: () => Promise<string | void>) => { setBusy(key); setNote(''); setError(''); try { setNote((await work()) ?? '') } catch (e) { setError((e as Error).message) } setBusy('') }
  const find = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const id = String(new FormData(e.currentTarget).get('number')).trim().toUpperCase(); setBusy('find'); setLost('')
    try { const { orders: [o] } = await api<{ orders: OrderView[] }>(`/api/orders/live?ids=${encodeURIComponent(id)}`, undefined, 'GET', null); if (o) onFollow(o); else setLost('No order of yours has that number.') } catch (x) { setLost((x as Error).message) }
    setBusy('')
  }
  const taste = (id: string, v: Verdict) => { const on = me.user[v].includes(id); return <button key={v} className={`chip ${v}`} aria-pressed={on} disabled={!!busy} onClick={() => void act(id, () => onTaste(id, on ? null : v))}>{v === 'loved' ? <HeartIcon size={18} /> : <NeverIcon size={18} />}{v === 'loved' ? 'Loved it' : 'Not again'}</button> }
  const row = (o: Past) => {
    const now = me.orders.find(x => x.order_id === o.order_id), order = now ? { ...o, status: now.status, timeline: now.timeline, can_cancel: now.can_cancel } : o, shown = open === o.order_id
    return (
      <li key={o.order_id} className={`past-order${order.status === 'CANCELLED' ? ' off' : ''}`}>
        <div className="past-row">
          <button className="past-open" aria-expanded={shown} onClick={() => setOpen(shown ? '' : o.order_id)}><Katori name={o.dishes[0]?.name ?? ''} size={56} /><span><b>{o.dishes.map(d => `${d.quantity > 1 ? `${d.quantity} × ` : ''}${dishName(d.name)}`).join(', ')}</b><small>{o.restaurant.name}, {dayOf(o.placed_at)}</small>{state(order) && <small className={isLive(order) ? 'live' : ''}>{state(order)}</small>}</span></button>
          <button className="btn add" disabled={!!busy} onClick={() => void act(o.order_id, () => onAgain(o.order_id))} aria-label={`Order again from ${o.restaurant.name}, ${rupees(o.total)} last time`}><strong>{rupees(o.total)}</strong>Again</button>
        </div>
        {shown && <div className="receipt">
          <ul>{o.dishes.map(d => <li key={`${d.dish_id}${d.added_by ?? ''}`}><p><span>{d.quantity} × {d.name}{d.added_by ? `, for ${d.added_by}` : ''}</span><span>{rupees(d.unit_price * d.quantity)}</span></p>{order.status === 'DELIVERED' && <div className="chips">{taste(d.dish_id, 'loved')}{taste(d.dish_id, 'disliked')}</div>}</li>)}</ul>
          <p className="paid"><span>{order.status === 'CANCELLED' ? 'Cancelled, so not charged' : o.discount ? `Paid, after ${rupees(o.discount)} off` : 'Paid'}</span><strong>{rupees(o.total)}</strong></p>
          <div className="track"><Steps order={order} /></div>
          <div className="chips">{isLive(order) && <button className="btn quiet" onClick={() => onFollow(order)}>Follow it live</button>}<a className="btn quiet" href={invoicePath(o.order_id)} target="_blank" rel="noopener">Open invoice</a></div>
          <p className="fine">Order {o.order_id}, to {o.address}</p>
        </div>}
      </li>
    )
  }
  const months = Map.groupBy(list ?? [], o => monthOf(o.placed_at))
  return (
    <main className="browse">
      <div className="shelves">
        <div className="hello"><h1>Your orders</h1>{month && month.count > 0 && <p>This month: {month.count} {month.count === 1 ? 'order' : 'orders'}, <b>{rupees(month.spent)}</b> paid{month.saved > 0 && <>, <b>{rupees(month.saved)}</b> saved</>}.</p>}</div>
        <p className="sr" role="status">{note}</p>
        {error && <div className="none"><p className="error" role="alert">{error}</p>{!list && <button className="btn quiet" onClick={() => void load()}>Try again</button>}</div>}
        {!list ? !error && <Thinking label="Finding your orders" /> : !list.length ? <div className="none"><h2>Nothing ordered yet</h2><p>Your receipts will be here, ready to order again.</p><div className="chips"><button className="btn primary" onClick={onMenu}>See the menu</button><button className="btn quiet" onClick={onAsk}>Ask Genie</button></div></div>
          : [...months].map(([name, all]) => <section key={name} className="month" aria-label={name}><h2>{name}</h2><ul>{all.map(row)}</ul></section>)}
        {more && <button className="btn quiet" disabled={!!busy} onClick={() => void load(list!.at(-1)!.order_id)}>Show older orders</button>}
        {list && <form className="setup find" onSubmit={e => void find(e)}><label className="field"><span>Incognito orders are never listed here. To see one, enter its number.</span><input name="number" required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={14} placeholder="TW…" /></label><button className="btn quiet" disabled={!!busy}>Find the order</button>{lost && <p className="error" role="alert">{lost}</p>}</form>}
        <SmallPrint />
      </div>
      <div className="dock">{children}</div>
    </main>
  )
}
