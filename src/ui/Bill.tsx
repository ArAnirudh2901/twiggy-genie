'use client'
import { useEffect, useRef, useState } from 'react'
import type { PreviewCard } from '@/domain/events'
import { forPerson } from '@/domain/notes'
import type { CartView, OrderView } from '@/server/commerce'
import { api, ApiError, rupees, type Me } from './api'
import { Thinking } from './art'
import { clock, SmartAdd } from './Tiffin'

type SetQuantity = (id: string, name: string, q: number) => void
export function Bill({ p, active, busy, onYes, onNo, onSet, onPlace, member }: { member: boolean; onPlace: () => void; p: PreviewCard; active: boolean; busy: boolean; onYes: () => void; onNo: () => void; onSet: SetQuantity }) {
  const { offer, to_pay } = p.cart
  return (
    <div className={`bill${active ? '' : ' past'}`}>
      <table><caption className="sr">Bill</caption><tbody>{p.cart.items.map(i => <tr key={i.dish_id}><td>{i.quantity} × {i.name}</td><td>{rupees(i.line_total)}</td></tr>)}</tbody>{offer && <tbody className="off"><tr><td>{offer.title}</td><td>−{rupees(offer.saves)}</td></tr></tbody>}<tfoot><tr><th scope="row">{offer ? 'You pay' : 'Total'}</th><td>{rupees(to_pay)}</td></tr></tfoot></table>
      <p>To {p.address}{active && <> <button type="button" className="undo" disabled={busy} onClick={onPlace}>Change</button></>}</p>{!!p.cart.eta_minutes && <p>{p.cart.eta_minutes} minutes{active && `, so at about ${clock(Date.now() + p.cart.eta_minutes * 60_000)} if you order now`}</p>}{p.note && p.ask === 1 && <p className="warn">{forPerson(p.note)}</p>}
      {active && p.ask === 1 && p.cart.smart_adds[0] && <SmartAdd s={p.cart.smart_adds[0]} cart={p.cart} busy={busy} onSet={onSet} />}
      {active && <div className="bill-act"><button className="btn primary" disabled={busy} onClick={onYes}>{!member ? 'Sign up to place it' : p.ask === 2 ? `Yes, spend ${rupees(to_pay)}` : 'Yes, place it'}</button><button className="btn quiet" disabled={busy} onClick={onNo}>Not now</button></div>}
    </div>
  )
}

type Previewed = CartView & { confirmation_id: string; expires_at: string; delivery_address: string }
interface Placed { status: 'placed' | 'second_confirmation_required' | 'waiting_for_user'; order: OrderView | null; confirmation_id: string | null; expires_at: string | null }
const STALE = ['CART_CHANGED', 'CONFIRMATION_EXPIRED', 'CONFIRMATION_INVALID', 'CONFIRMATION_USED', 'OFFER_INVALID']

export function Checkout({ me, cart, onJoin, onAddress, onSet, onPlaced, onAsked, onClose }: { me: Me; cart: CartView; onJoin: () => void; onAddress: () => void; onSet: SetQuantity; onPlaced: (o: OrderView) => void; onAsked: () => void; onClose: () => void }) {
  const [quote, setQuote] = useState<{ id: string; card: PreviewCard } | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(true), latest = useRef(0)
  const { user } = me, offer = cart.offer?.code, facts = JSON.stringify([cart.items.map(i => [i.dish_id, i.quantity]), offer, user.address, user.recipient, user.pinned])
  const price = async (why = '') => {
    const mine = ++latest.current
    setBusy(true); setError(why)
    try {
      const p = await api<Previewed>('/api/v1/orders/preview', offer ? { offer_code: offer } : {})
      if (mine === latest.current) setQuote({ id: p.confirmation_id, card: { cart: p, address: p.delivery_address, expires_at: p.expires_at, ask: 1, note: p.warnings[0] ?? null } })
    } catch (e) {
      if (mine !== latest.current) return
      if (e instanceof ApiError && e.code === 'ADDRESS_NEEDED') return onAddress()
      setQuote(null); setError((e as Error).message)
    }
    if (mine === latest.current) setBusy(false)
  }
  useEffect(() => { if (cart.items.length) void price(); else onClose() }, [facts]) // eslint-disable-line react-hooks/exhaustive-deps
  const place = async () => {
    if (!user.email) return onJoin()
    if (!quote) return
    setBusy(true); setError('')
    try {
      const r = await api<Placed>('/api/v1/orders', { confirmation_id: quote.id })
      if (r.order) return onPlaced(r.order)
      if (r.status === 'waiting_for_user') return onAsked()
      setQuote({ id: r.confirmation_id!, card: { ...quote.card, ask: 2, expires_at: r.expires_at! } })
    } catch (e) {
      const { code, details } = e instanceof ApiError ? e : { code: '', details: {} as Record<string, unknown> }
      if (typeof details.order_id === 'string') { const o = await api<OrderView>(`/api/v1/orders/${details.order_id}`).catch(() => null); if (o) return onPlaced(o) }
      if (STALE.includes(code)) return void price('The bill has changed. Check it again before you say yes.')
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const pay = quote?.card.cart.to_pay ?? 0, why = [pay > 2000 && 'above ₹2,000', user.budget && pay > user.budget && `over your usual budget of ${rupees(user.budget)}`].filter(Boolean).join(' and ')
  return (
    <div className="setup">
      {!quote && busy && <Thinking label="Adding up your bill" />}
      {quote?.card.ask === 2 && <p role="alert">This order is {why || 'a large one'}. Do you want to spend {rupees(pay)}?</p>}
      {quote && <div className="checkout"><p>From {quote.card.cart.restaurant?.name}</p><Bill p={quote.card} active busy={busy} member={!!user.email} onYes={() => void place()} onNo={onClose} onSet={onSet} onPlace={onAddress} /></div>}
      {error && <p className="error" role="alert">{error}</p>}
      {!quote && !busy && <button className="btn quiet" onClick={() => void price()}>Try again</button>}
    </div>
  )
}
