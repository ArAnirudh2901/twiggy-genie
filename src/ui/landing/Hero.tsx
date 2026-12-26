'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import type { Pool } from '@/server/agent/suggest'
import type { Peek } from '@/server/agent/peek'
import { CITIES } from '@/domain/types'
import { readUtterance } from '@/domain/utterance'
import { ALLERGEN_LABEL, api, DIET_LABEL, dishName, rupees } from '../api'
import { FoodMark } from '../art'
import { one, pickExamples } from '../examples'
import { CITY, recall, remember } from '../session'
import { Thali } from './Thali'

export function Hero({ pool }: { pool: Pool }) {
  const [text, setText] = useState(''), [city, setCity] = useState<string>(CITIES[0]), [seen, setSeen] = useState<Peek | null>(null), [failed, setFailed] = useState(false), router = useRouter(), u = readUtterance(text), asked = text.trim()
  useEffect(() => { setText(t => t || (one(pool.full) ?? '')); setCity(c => CITIES.find(x => x === recall(CITY)) ?? c) }, [pool])
  useEffect(() => {
    if (!asked) { setSeen(null); setFailed(false); return }
    let old = false
    const wait = setTimeout(() => { api<Peek>('/api/try', { text: asked, city }).then(p => { if (!old) { setSeen(p); setFailed(false) } }, () => { if (!old) { setSeen(null); setFailed(true) } }) }, 220)
    return () => { old = true; clearTimeout(wait) }
  }, [asked, city])
  const limits = [u.maxTotal && `Up to ${rupees(u.maxTotal)}`, u.maxEta && `Within ${u.maxEta} min`, ...u.avoidAllergens.map(a => `No ${(ALLERGEN_LABEL[a] ?? a).toLowerCase()}`), u.diet && u.diet !== 'nonveg' && DIET_LABEL[u.diet]].filter((l): l is string => !!l).slice(0, 4)
  const go = () => { try { if (asked) sessionStorage.setItem('twiggy-first', asked) } catch {} router.push('/genie') }
  const dishes = seen?.dishes ?? [], gone = seen?.missing
  const sold = gone && `${gone.cities.length ? `You can get it in ${gone.cities.join(', ').replace(/, (?=[^,]*$)/, ' and ')}.` : 'No kitchen in any city sells it.'}${dishes.length ? ' Closest here:' : ''}`
  const note = sold ? sold : failed ? 'The menus did not load. Open Genie and ask there.' : !asked ? 'Say what you feel like eating.' : !seen ? 'Looking through the menus' : !seen.understood ? 'Name a dish, a taste or a price.' : 'Nothing fits all of that. Raise the price or the time.'
  const total = gone ? `No ${gone.food} in` : dishes.length ? (seen!.match ? `${seen!.found} ${seen!.found === 1 ? 'dish fits' : 'dishes fit'} in` : 'Closest dishes in') : 'Menus in'
  return (
    <section className="hero night">
      <h1><span className="meal"><span className="breakfast">Breakfast</span><span className="lunch">Lunch</span><span className="dinner">Dinner</span></span> ordered in one sentence</h1>
      <Thali />
      <form className="ask" onSubmit={e => { e.preventDefault(); go() }}>
        <label htmlFor="hunger" className="sr">What do you feel like eating?</label>
        <textarea id="hunger" rows={2} maxLength={300} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go() } }} enterKeyHint="go" />
        <div className="ask-row"><ul aria-label="Limits Genie read in your sentence">{limits.map(l => <li key={l}>{l}</li>)}</ul><button className="btn go" type="submit">Find my meal</button></div>
      </form>
      <p className="by-hand">Rather look around? <Link href="/menu">Browse the menu</Link></p>
      <div className="found">
        <div className="found-in"><label htmlFor="city">{total}</label><select id="city" value={city} onChange={e => { setCity(e.target.value); remember(CITY, e.target.value) }}>{CITIES.map(c => <option key={c}>{c}</option>)}</select><button type="button" className="another" onClick={() => setText(pickExamples(pool, [text])[0] ?? text)}>Try another</button></div>
        <ul>{sold && <li className="note">{sold}</li>}{dishes.map(d => <li key={d.id}><FoodMark type={d.veg_type} size={14} /><p><b>{d.quantity > 1 && `${d.quantity} × `}{dishName(d.name)}</b><small>{d.restaurant}, {d.eta_minutes} min</small></p>{d.to_pay < d.price && <s><span className="sr">Menu price </span>{rupees(d.price)}</s>}<strong>{rupees(d.to_pay)}</strong></li>)}{!dishes.length && !sold && <li className="note">{note}</li>}</ul>
        <p className="sr" role="status">{dishes.length ? `${total} ${city}. ${sold ? `${sold} ` : ''}First: ${dishes[0]!.name}, ${rupees(dishes[0]!.to_pay)}.` : asked && seen ? note : ''}</p>
      </div>
    </section>
  )
}
