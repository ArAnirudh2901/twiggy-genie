'use client'
import { useState, type FormEvent } from 'react'
import type { PlanDay } from '@/server/plan'
import { api, dishName, rupees, type Me } from './api'
import { FoodMark, Katori } from './art'

const dayName = (day: string, i: number, today: string) => (day === today ? 'Tonight' : i === 1 ? 'Tomorrow' : new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' }))
/** Seven dinners inside the person's own rules and price. Nothing is ordered until they say so. */
export function Week({ me, onPlan, onAdd }: { me: Me; onPlan: (p: PlanDay[]) => void; onAdd: (d: PlanDay) => void }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), days = me.plan
  const call = async (key: string, body?: object) => { setBusy(key); setError(''); try { onPlan((await api<{ plan: PlanDay[] }>('/api/plan', body ?? {}, body ? 'POST' : 'DELETE')).plan) } catch (e) { setError((e as Error).message) } setBusy('') }
  if (!days.length) return (
    <form className="plan-start" onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); void call('make', { max_price: Number(new FormData(e.currentTarget).get('max')) }) }}>
      <div><h2>Plan a week of dinners</h2><p>One dish a night that fits your food rules, as varied as the kitchens near you allow. Swap any of them, and order only on the nights you want to.</p></div>
      <div className="plan-row"><label><span>Up to ₹ each</span><input name="max" type="number" inputMode="numeric" min={50} max={5000} required defaultValue={me.user.budget ?? 350} /></label><button className="btn primary" disabled={!!busy}>Plan my week</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  )
  return (
    <section className="week" aria-label="Your week of dinners">
      <header><h2>Your week</h2><p>{days.length} {days.length === 1 ? 'dinner' : 'dinners'}, {rupees(days.reduce((s, d) => s + d.to_pay, 0))} in all</p><button className="btn quiet" disabled={!!busy} onClick={() => void call('clear')}>Clear plan</button></header>
      <ol>{days.map((d, i) => (
        <li key={d.day} className={d.day === me.today ? 'tonight' : ''}>
          <h3>{dayName(d.day, i, me.today)}</h3><Katori name={d.name} size={64} />
          <p><b><FoodMark type={d.veg_type} size={13} />{dishName(d.name)}</b><small>{d.fits ? d.restaurant : 'No longer fits your food rules'}</small><small>{d.to_pay < d.price && <><s><span className="sr">Menu price </span>{rupees(d.price)}</s> </>}<strong>{rupees(d.to_pay)}</strong></small></p>
          {d.day === me.today && d.fits && <button className="btn primary" disabled={!!busy} onClick={() => onAdd(d)}>Order tonight’s</button>}
          <button className="btn quiet" disabled={!!busy} onClick={() => void call(d.day, { swap: d.day })} aria-label={`Swap ${dishName(d.name)} for another dish`}>{busy === d.day ? 'Swapping' : 'Swap'}</button>
        </li>
      ))}</ol>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}
