'use client'
import { useState } from 'react'
import type { OpenApproval } from '@/server/approvals'
import type { OrderView } from '@/server/commerce'
import { api, ApiError, rupees } from './api'
import { canPasskey, makeWith, signWith } from './passkey'
import { Left } from './Tiffin'

/** An order or a cancellation that waits for the person. The bill comes from our server. An order also needs a passkey, which signs this one bill. */
export function ApproveOrder({ ask, onDone, onOver }: { ask: OpenApproval; onDone: (said: string, order: OrderView | null) => void; onOver: (why: string) => void }) {
  const [busy, setBusy] = useState(false), [twice, setTwice] = useState(false), [hide, setHide] = useState(ask.incognito), [stuck, setStuck] = useState(false), [error, setError] = useState('')
  const place = ask.action === 'place', key = ask.passkey, able = !key || canPasskey(), fresh = !!key && !key.keys.length
  const answer = async (allow: boolean, disconnect = false) => {
    if (allow && ask.reasons.length && !twice) return setTwice(true)
    setBusy(true); setError('')
    try {
      // The prompt comes first, straight from the press. Safari refuses it any later.
      const proof = !allow || !key ? {} : fresh ? { made: await makeWith(key) } : { signed: await signWith(key) }
      const { order } = await api<{ order: OrderView | null }>('/api/approve', { id: ask.id, allow, sure: twice, disconnect, ...(place && !ask.incognito_fixed ? { incognito: hide } : {}), ...proof })
      onDone(allow ? `Your order from ${ask.restaurant} is ${place ? 'placed' : 'cancelled'}.` : ask.own ? 'Not ordered. Your tiffin is as it was.' : `Refused. Nothing was ${place ? 'ordered' : 'cancelled'}.${disconnect ? ` ${ask.app} is disconnected.` : ''}`, order)
    } catch (e) { setError((e as Error).message); setStuck(!(e instanceof ApiError) || e.code === 'PASSKEY'); setBusy(false); if (e instanceof ApiError) onOver(e.message) }
  }
  return (
    <div className="setup">
      <p>{ask.own ? 'You asked for your passkey on every order, so confirm this one.' : <><b>{ask.app}</b> wants to {place ? 'place' : 'cancel'} this order. Nothing happens unless you allow it here. If you did not ask for it, refuse.</>}</p>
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
      {place && !ask.own && (ask.incognito_fixed === 'reward'
        ? <p className="fine">This bill uses a reward you earned, so it cannot be incognito. For that, ask your app for an incognito order.</p>
        : <div><label className="tick"><input type="checkbox" checked={hide} disabled={busy} onChange={e => setHide(e.target.checked)} /><span>Keep this order incognito</span></label><p className="fine">It stays out of your orders, usual dishes and savings, and other apps cannot list it. {ask.app} still knows about it, and Twiggy keeps a record for refunds.</p></div>)}
      {twice && <p role="alert">{ask.reasons.includes('ABOVE_2000') ? 'This order is above ₹2,000.' : 'This order is over your usual budget.'} Do you really want to spend {rupees(ask.total)}?</p>}
      {!place && <Left until={Date.parse(ask.expires_at)}>{left => <p><b role="timer">{left}</b> left before the kitchen starts.</p>}</Left>}
      {!able ? <p className="error" role="alert">This browser cannot use passkeys. Open this page in Safari, Chrome, Edge or Firefox{ask.own ? '' : ', or order in the chat here'}.</p>
        : fresh && <p className="fine">Orders from apps need your fingerprint, your face or your screen lock. The first time, your device saves a passkey for that. Twiggy never sees your fingerprint or face.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {stuck && !fresh && <p className="fine">Lost your passkey? You can remove it in your profile, which takes a day.{ask.own ? '' : ' Until then you can order in the chat here.'}</p>}
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy || !able} onClick={() => void answer(true)}>{!place ? 'Cancel order' : ask.reasons.length && twice ? `Yes, spend ${rupees(ask.total)}` : fresh ? 'Make a passkey and place order' : 'Place order'}</button>
        <button className="btn quiet" disabled={busy} onClick={() => void answer(false)}>{ask.own ? 'Not now' : 'Refuse'}</button>
        {!ask.own && <button className="btn quiet" disabled={busy} onClick={() => void answer(false, true)}>Refuse and disconnect the app</button>}
      </div>
    </div>
  )
}
