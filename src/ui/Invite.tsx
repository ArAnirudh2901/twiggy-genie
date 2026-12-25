'use client'
import { useEffect, useState } from 'react'
import type { Invite as Data } from '@/server/referrals'
import { api, rupees } from './api'
import { Thinking } from './art'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })
export function Invite() {
  const [d, setD] = useState<Data | null>(null), [error, setError] = useState(''), [note, setNote] = useState('')
  useEffect(() => { void api<Data>('/api/referral', undefined, 'GET', null).then(setD, e => setError(e.message)) }, [])
  if (!d) return error ? <p className="error" role="alert">{error}</p> : <Thinking label="Getting your code" />
  const { rules } = d
  const share = async () => {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return void navigator.share({ title: 'Twiggy Genie', text: `Order food in one sentence. My code is ${d.code}.`, url: d.link }).catch(() => {})
    try { await navigator.clipboard.writeText(d.link); setNote('Link copied.') } catch { setNote('Copy the link below.') }
  }
  return (
    <div className="setup">
      <p>You get a {rupees(200)} coupon for every friend who joins with your code.</p>
      <p className="ticket"><span className="sr">Your code: </span>{d.code}</p>
      <button className="btn primary wide" onClick={() => void share()}>Share my link</button>
      <input className="link" readOnly value={d.link} aria-label="Your invitation link" onFocus={e => e.currentTarget.select()} />
      {note && <p className="fine" role="status">{note}</p>}
      {d.ready.length > 0 && <section className="coupons" aria-label="Your coupons"><h3>Ready to use</h3><ul>{d.ready.map((c, i) => <li key={i}><b>{rupees(c.amount)} off</b><small>until {day(c.expires_at)}</small></li>)}</ul></section>}
      {(d.waiting > 0 || d.earned > 0) && <p>{[d.earned > 0 && `${rupees(d.earned)} earned so far.`, d.waiting > 0 && `${d.waiting} ${d.waiting === 1 ? 'friend has' : 'friends have'} joined and not finished a first order yet.`].filter(Boolean).join(' ')}</p>}
      <ul className="terms fine"><li>The friend is new, continues with Google, and pays {rupees(rules.friend_min)} or more for a first order that arrives.</li><li>Your coupon comes off any bill of {rupees(rules.min_order)} or more. It works once, for {rules.days} days, in place of other offers.</li><li>Up to {rules.most} coupons in {rules.per_days} days. Any more wait for their turn.</li></ul>
    </div>
  )
}
