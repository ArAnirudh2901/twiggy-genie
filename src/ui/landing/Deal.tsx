'use client'
import { useState, type CSSProperties } from 'react'
import type { Deal } from '@/server/landing'
import { rupees } from '../api'
import { MinusIcon, PlusIcon } from '../art'
import { Katori } from '../Katori'

/** One bill the visitor can change, next to the rest of the board. Every total was worked out by the code that charges real orders. */
export function DealBill({ deals }: { deals: Deal[] }) {
  const [at, setAt] = useState(0), [count, setCount] = useState(3), d = deals[at]!, b = d.bills[count - 1]!, pay = rupees(b.pay)
  return (
    <div className="bill-board">
      <div className="deal-dish" aria-hidden="true"><Katori key={d.name} name={d.name} size={300} /></div>
      <div className="deal-now">
        <div className="deal-what"><div className="stepper" role="group" aria-label={`Quantity of ${d.name}`}><button type="button" disabled={count === 1} onClick={() => setCount(count - 1)} aria-label="One less"><MinusIcon size={22} /></button><output>{count}</output><button type="button" disabled={count === d.bills.length} onClick={() => setCount(count + 1)} aria-label="One more"><PlusIcon size={22} /></button></div><h3>{d.name}</h3></div>
        <p className="deal-pay" aria-live="polite" style={{ '--n': pay.length } as CSSProperties}><strong key={pay}>{pay}</strong></p>
        <p className="deal-why">{b.pay < b.subtotal ? <><s><span className="sr">Menu price </span>{rupees(b.subtotal)}</s> {b.offer}.</> : 'Menu price. No offer fits yet.'}</p>
      </div>
      <ul className="board" aria-label="Choose a dish">{deals.map((x, i) => <li key={x.name}><button type="button" aria-pressed={i === at} onClick={() => setAt(i)}><span>{x.name}</span><strong>{rupees(x.bills[count - 1]!.pay)}</strong></button></li>)}</ul>
    </div>
  )
}
