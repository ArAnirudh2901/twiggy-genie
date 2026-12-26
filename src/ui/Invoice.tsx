'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { Invoice } from '@/server/invoice'
import { api, ApiError, rupees, stepName } from './api'
import { Mark, Thinking } from './art'

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })
export const invoicePath = (id: string) => `/invoice/${id}`

export function InvoiceBody({ i, kept = false }: { i: Invoice; kept?: boolean }) {
  return (
    <div className="invoice">
      <dl>
        <div><dt>Order</dt><dd>{i.order_id}</dd></div><div><dt>From</dt><dd>{i.restaurant}</dd></div><div><dt>To</dt><dd>{i.address}</dd></div><div><dt>Ordered</dt><dd>{when(i.placed_at)}</dd></div>
        {i.cancelled_at ? <div><dt>Cancelled</dt><dd>{when(i.cancelled_at)}</dd></div> : i.delivered_at ? <div><dt>Delivered</dt><dd>{when(i.delivered_at)}</dd></div> : !kept && <div><dt>Status</dt><dd>{stepName(i.status)}</dd></div>}
      </dl>
      <table>
        <thead><tr><th scope="col">Dish</th><th scope="col">Price</th><th scope="col">Amount</th></tr></thead>
        <tbody>{i.items.map((l, n) => <tr key={n}><td>{l.quantity} × {l.name}{l.added_by ? `, for ${l.added_by}` : ''}</td><td>{rupees(l.unit_price)}</td><td>{rupees(l.amount)}</td></tr>)}</tbody>
        <tfoot>
          {i.discount > 0 && <><tr><th scope="row" colSpan={2}>Menu price</th><td>{rupees(i.subtotal)}</td></tr><tr><th scope="row" colSpan={2}>Discount{i.offer_code ? `, ${i.offer_code}` : ''}</th><td>−{rupees(i.discount)}</td></tr></>}
          <tr className="sum"><th scope="row" colSpan={2}>{i.cancelled_at ? 'Cancelled, so not charged' : 'Total'}</th><td>{rupees(i.charged)}</td></tr>
        </tfoot>
      </table>
    </div>
  )
}
export function Invoices({ list }: { list: Invoice[] }) {
  const [one] = list
  if (list.length === 1 && one) return <div className="bill-copy"><InvoiceBody i={one} kept /><a className="btn quiet" href={invoicePath(one.order_id)} target="_blank" rel="noopener">Open to print or save</a></div>
  return <ul className="bill-list">{list.map(i => <li key={i.order_id}><a href={invoicePath(i.order_id)} target="_blank" rel="noopener"><span><b>{i.restaurant}</b><small>{when(i.placed_at)}{i.cancelled_at ? ', cancelled' : ''}</small></span><strong>{rupees(i.charged)}</strong></a></li>)}</ul>
}
export function InvoicePage({ id }: { id: string }) {
  const [i, setI] = useState<Invoice | null>(null), [note, setNote] = useState(''), [login, setLogin] = useState(false)
  useEffect(() => { let on = true; api<Invoice>(`/api/invoice/${encodeURIComponent(id)}`, undefined, 'GET', null).then(x => { if (on) { setI(x); document.title = `Invoice ${x.order_id}` } }, e => { if (!on) return; setLogin(e instanceof ApiError && (e.status === 401 || e.code === 'LOGIN_NEEDED')); setNote(e instanceof ApiError && e.status === 400 ? 'That is not an order number. It starts with TW and has 10 characters.' : (e as Error).message) }); return () => { on = false } }, [id])
  if (!i && !note) return <main className="gate"><Thinking label="Finding your invoice" /></main>
  if (!i) return <main className="gate"><div className="setup"><div className="setup-head"><Mark size={52} /><h1>{login ? 'Log in to see this invoice' : 'No invoice here'}</h1></div><p role="alert">{login ? 'Only the person who ordered can open it. Log in, then open this link again.' : note}</p><Link className="btn primary" href={login ? '/genie?login' : '/genie'}>{login ? 'Log in' : 'Open Twiggy Genie'}</Link></div></main>
  return (
    <main className="gate sheet-page"><div className="setup">
      <div className="setup-head"><Mark size={52} /><h1>Invoice</h1></div>
      <InvoiceBody i={i} />
      <p className="fine">Twiggy is a demo, so no money was taken. This is not a tax invoice.</p>
      <div className="sheet-foot no-print"><button className="btn primary" onClick={() => window.print()}>Print or save as PDF</button><Link className="btn quiet" href="/genie">Back to Twiggy</Link></div>
    </div></main>
  )
}
