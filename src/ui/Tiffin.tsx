'use client'
import { useEffect, useState, type ReactNode } from 'react'
import type { CartView, OrderView } from '@/server/commerce'
import { cancelUntil } from '@/domain/lifecycle'
import type { BundlePrice } from '@/domain/offers'
import { api, dishName, dishSize, isLive, rupees, serverNow, STAGES, stepName } from './api'
import { FoodMark, FriendsIcon, Katori, Mark, MinusIcon, PlusIcon } from './art'
import { Carrier } from './Carrier'
import { canTell, startTelling, telling } from './notify'

export const Deal = ({ b }: { b: BundlePrice }) => <span className="deal"><b>{b.count} for {rupees(b.pay)}</b>, {rupees(b.each)} each</span>

/** An extra that costs clearly less than its menu price. The server worked out the exact difference. */
export function SmartAdd({ s, cart, busy, onSet }: { s: CartView['smart_adds'][number]; cart: CartView; busy: boolean; onSet: (id: string, name: string, q: number) => void }) {
  const have = cart.items.find(i => i.dish_id === s.dish_id)?.quantity ?? 0
  return <button className="smart" disabled={busy} onClick={() => onSet(s.dish_id, s.name, have + s.quantity)}><Katori name={s.name} size={40} /><span><b>{have ? `${s.quantity} more` : s.quantity} {dishName(s.name)}</b><small>{s.extra > 0 ? `${rupees(s.extra)} extra` : s.extra ? `Pay ${rupees(-s.extra)} less` : 'Free'} instead of {rupees(s.worth)}</small></span><PlusIcon size={18} /></button>
}
export const clock = (iso: string | number) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })
/** An order from another chat, in one line. */
const Other = ({ order, onOpen }: { order: OrderView; onOpen?: () => void }) => { const text = <><b>{STAGES.find(([s]) => s === order.status)?.[1]}</b><small>{order.restaurant.name}, {rupees(order.total)}</small></>; return <li>{onOpen ? <button onClick={onOpen}>{text}</button> : <div>{text}</div>}</li> }
/** Offers messages while this page is in the background. Without a push service a closed page cannot get any, and the text says so. */
function Tell() {
  const [on, setOn] = useState<boolean | null>(null), [note, setNote] = useState('')
  useEffect(() => { if (canTell()) setOn(telling()) }, [])
  if (note) return <p className="fine" role="status">{note}</p>
  if (on !== false) return null
  return <button className="btn quiet" onClick={() => void startTelling().then(ok => { setOn(ok); setNote(ok ? 'You will get a message at each step while this tab stays open.' : 'Messages are blocked in your browser.') }, () => setNote('Messages do not work in this browser.'))}>Tell me when it moves</button>
}
/** Counts down by the server's clock and shows nothing once the time is over. */
export function Left({ until, children }: { until: number; children: (left: string) => ReactNode }) {
  const [now, setNow] = useState(serverNow)
  useEffect(() => { const t = setInterval(() => setNow(serverNow()), 1000); return () => clearInterval(t) }, [])
  const s = Math.ceil((until - now) / 1000)
  return s > 0 ? children(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`) : null
}
/** Every change of status with its time. An order on its way also shows what is still to come, one that is over only what happened. */
export function Steps({ order }: { order: Pick<OrderView, 'status' | 'timeline'> }) {
  const over = order.status === 'CANCELLED' || order.status === 'DELIVERED', all = order.timeline.filter(t => !over || t.done), at = all.findLastIndex(t => t.done)
  return <ol>{all.map((t, i) => <li key={t.status} className={t.done ? 'done' : ''} aria-current={i === at && !over ? 'step' : undefined}><span>{stepName(t.status)}</span><time dateTime={t.at}>{clock(t.at)}</time></li>)}</ol>
}
export function Track({ order, tell, onCancel }: { order: OrderView; tell: boolean; onCancel?: () => void }) {
  const at = STAGES.findIndex(([s]) => s === order.status), dead = order.status === 'CANCELLED', due = order.timeline.find(t => t.status === 'DELIVERED')
  return (
    <div className={`track${dead ? ' dead' : ''}`}>
      <p className="track-now"><strong>{dead ? 'Cancelled' : STAGES[at]?.[1]}</strong><span>{!dead && at < 4 && due ? `Arrives at ${clock(due.at)}, from ` : ''}{order.restaurant.name}, {rupees(order.total)}</span></p>
      {!dead && <div className="route" aria-hidden="true"><i style={{ transform: `scaleX(${at / 4})` }} /><span className="rider" style={{ transform: `translateX(${at * 25}cqi)` }}><Mark size={30} /></span></div>}
      <Steps order={order} />
      <p className="fine">Order {order.order_id}, to {order.address}. {order.status !== 'CANCELLED' && 'Twiggy is a demo, so nobody really cooks or rides, but the times are estimated for this trip in the usual traffic.'}</p>
      {tell && <Tell />}
      {order.can_cancel && onCancel && <Left until={cancelUntil(order)}>{left => <div className="undo-order"><button className="btn quiet" onClick={onCancel}>Cancel order</button><p><b role="timer">{left}</b> left to cancel</p></div>}</Left>}
    </div>
  )
}
export function Tiffin({ cart, order, others, incognito, busy, waiting, onSet, onCheckout, onCancel, onCart, onOther }: { cart: CartView; order: OrderView | null; others: OrderView[]; incognito: boolean; busy: boolean; waiting: boolean; onOther: (o: OrderView) => (() => void) | undefined; onSet: (id: string, name: string, q: number) => void; onCheckout: () => void; onCancel: () => void; onCart: () => void }) {
  const [link, setLink] = useState(''), [note, setNote] = useState(''), n = cart.items.length, packed = !n && isLive(order)
  useEffect(() => { if (!n) setLink('') }, [n])
  useEffect(() => { if (!link) return; const t = setInterval(() => { if (!document.hidden) onCart() }, 4000); return () => clearInterval(t) }, [link, onCart])
  const share = async () => {
    try {
      const url = link || new URL((await api<{ path: string }>('/api/group', {})).path, location.origin).href
      setLink(url)
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: `Order with me from ${cart.restaurant?.name}`, url }).catch(() => {})
      else { await navigator.clipboard.writeText(url); setNote('Link copied. Dishes your friends add will appear here.') }
    } catch (e) { setNote((e as Error).message || 'Copy the link below.') }
  }
  return (
    <div className="tiffin">
      <Carrier state={packed ? 'latched' : waiting ? 'closed' : 'open'} base={n ? <><span>{cart.eta_minutes ? `About ${cart.eta_minutes} min` : ''}</span><strong>{cart.offer && <s><span className="sr">Menu price </span>{rupees(cart.total)}</s>}{rupees(cart.to_pay)}</strong></> : packed ? <><span>{order.items.reduce((s, i) => s + i.quantity, 0)} packed</span><strong>{rupees(order.total)}</strong></> : undefined}>
        {cart.items.map(i => (
          <div key={i.dish_id} className="tier dish">
            <Katori name={i.name} size={50} />
            <div className="dish-text"><b><FoodMark type={i.veg_type} size={13} />{dishName(i.name)}</b><small>{[dishSize(i.name), rupees(i.line_total), i.added_by && `added by ${i.added_by}`].filter(Boolean).join(', ')}</small></div>
            <div className="stepper" role="group" aria-label={`Quantity of ${i.name}`}><button disabled={busy} onClick={() => onSet(i.dish_id, i.name, i.quantity - 1)} aria-label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`}><MinusIcon size={16} /></button><output>{i.quantity}</output><button disabled={busy || i.quantity >= 20} onClick={() => onSet(i.dish_id, i.name, i.quantity + 1)} aria-label={`One more ${i.name}`}><PlusIcon size={16} /></button></div>
          </div>
        ))}
        {packed && order.items.map(i => <div key={i.name} className="tier word small">{i.quantity} × {i.name}</div>)}
        {!n && !packed && <div className="tier word faint">Your tiffin is empty</div>}
      </Carrier>
      {n > 0 && <div className="tiffin-actions"><p>From {cart.restaurant?.name}</p>{cart.offer && <p className="saving"><b>You save {rupees(cart.offer.saves)}</b> {cart.offer.title}</p>}{cart.smart_adds.map(s => <SmartAdd key={s.dish_id} s={s} cart={cart} busy={busy} onSet={onSet} />)}{cart.warnings.map(w => <p key={w} className="warn">{w}</p>)}{!waiting && <button className="btn primary wide" disabled={busy} onClick={onCheckout}>Show my bill</button>}{!incognito && <button className="btn quiet wide" onClick={share}><FriendsIcon />{link ? 'Share the link again' : 'Order with friends'}</button>}{note && <p className="fine" role="status">{note}</p>}{link && <input className="link" readOnly value={link} aria-label="Group order link" onFocus={e => e.currentTarget.select()} />}</div>}
      {isLive(order) && <Track order={order} tell={!incognito} onCancel={onCancel} />}
      {others.length > 0 && <section className="others"><h3>{isLive(order) || n ? 'Your other orders' : 'Your open orders'}</h3><ul>{others.map(o => <Other key={o.order_id} order={o} onOpen={onOther(o)} />)}</ul></section>}
    </div>
  )
}
