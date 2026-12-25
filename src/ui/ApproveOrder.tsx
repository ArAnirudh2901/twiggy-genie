'use client'
import { useState } from 'react'
import type { OpenApproval } from '@/server/approvals'
import { api, rupees } from './api'

/** An order or a cancellation that a connected app asked for. The bill comes from our server, and only these buttons can allow it. */
export function ApproveOrder({ ask, onDone }: { ask: OpenApproval; onDone: (said: string) => void }) {
  const [busy, setBusy] = useState(false), [twice, setTwice] = useState(false), [error, setError] = useState(''), place = ask.action === 'place'
  const answer = async (allow: boolean, disconnect = false) => {
    if (allow && ask.reasons.length && !twice) return setTwice(true)
    setBusy(true); setError('')
    try { await api('/api/approve', { id: ask.id, allow, sure: twice, disconnect }); onDone(allow ? (place ? `Your order from ${ask.restaurant} is placed.` : `Your order from ${ask.restaurant} is cancelled.`) : `Refused. Nothing was ${place ? 'ordered' : 'cancelled'}.${disconnect ? ` ${ask.app} is disconnected.` : ''}`) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  return (
    <div className="setup">
      <p><b>{ask.app}</b> wants to {place ? 'place' : 'cancel'} this order. Nothing happens unless you allow it here. If you did not ask for it, refuse.</p>
      <div className="bill asked">
        <h3>{ask.restaurant}</h3>
        <table>
          <tbody>
            {ask.items.map((i, n) => <tr key={n}><td>{i.quantity} × {i.name}</td><td>{i.price === null ? '' : rupees(i.price)}</td></tr>)}
            {ask.saves > 0 && <tr className="off"><td>{ask.offer ?? 'Offer'}</td><td>−{rupees(ask.saves)}</td></tr>}
          </tbody>
          <tfoot><tr><th scope="row">{place ? 'To pay' : 'Paid'}</th><td>{rupees(ask.total)}</td></tr></tfoot>
        </table>
        <p>To {ask.address}{place && `, in about ${ask.minutes} minutes`}</p>
      </div>
      {twice && <p role="alert">{ask.reasons.includes('ABOVE_2000') ? 'This order is above ₹2,000.' : 'This order is over your usual budget.'} Do you really want to spend {rupees(ask.total)}?</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="sheet-foot asked-foot">
        <button className="btn primary" disabled={busy} onClick={() => void answer(true)}>{!place ? 'Cancel order' : twice ? `Yes, spend ${rupees(ask.total)}` : 'Place order'}</button>
        <button className="btn quiet" disabled={busy} onClick={() => void answer(false)}>Refuse</button>
        <button className="btn quiet" disabled={busy} onClick={() => void answer(false, true)}>Refuse and disconnect the app</button>
      </div>
    </div>
  )
}
