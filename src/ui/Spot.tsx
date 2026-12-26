'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CITY_CENTRES } from '@/domain/geo'
import { CITIES, type City } from '@/domain/types'
import type { Area } from '@/server/area'
import { api } from './api'
import { PinIcon } from './art'
import { NO_SPOT, recall, remember } from './session'

export interface Spot { lat: number; lng: number; name: string; house?: string; address?: string }
export const whereAmI = () => new Promise<{ lat: number; lng: number; accuracy: number }>((ok, no) => {
  if (!navigator.geolocation) return no(new Error('This browser cannot share a location.'))
  navigator.geolocation.getCurrentPosition(p => { remember(NO_SPOT, null); ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }) }, e => { if (e.code === 1) remember(NO_SPOT, '1'); no(new Error(e.code === 1 ? 'Location is blocked for this site.' : 'Your location could not be found.')) }, { timeout: 10_000, maximumAge: 60_000, enableHighAccuracy: true })
})
/** For asking without a tap. Safari locks the whole page behind its question, so it is not asked again after a "no" or when the city is known. */
export const nearMe = async (known = false) => {
  const may = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => null)
  if (may?.state !== 'granted' && (known || recall(NO_SPOT))) throw new Error('Location is off for this visit.')
  return whereAmI()
}
export function SpotPicker({ city, auto, spot, onSpot }: { city: string; auto: boolean; spot: Spot | null; onSpot: (s: Spot | null) => void }) {
  const [note, setNote] = useState(''), [finding, setFinding] = useState(false), [text, setText] = useState(''), [areas, setAreas] = useState<Area[] | null>(null), [down, setDown] = useState(false), turn = useRef(0)
  const locate = useCallback(async (tapped = true) => {
    const mine = ++turn.current
    setFinding(true); setNote(''); setAreas(null); setText('')
    try {
      const at = await (tapped ? whereAmI() : nearMe()), a = await api<{ city: City | null; name: string | null; house: string; address: string }>('/api/area', at)
      if (turn.current !== mine) return
      if (a.city) onSpot({ lat: at.lat, lng: at.lng, house: a.house, address: a.address, name: a.name && a.name !== a.city ? `${a.name}, ${a.city}` : a.city }); else setNote('Twiggy does not deliver where you are. Search for an area in one of our cities.')
    } catch (e) { if (turn.current === mine) setNote(`${(e as Error).message} Search for the area instead.`) }
    if (turn.current === mine) setFinding(false)
  }, [onSpot])
  useEffect(() => { if (auto) void locate(false); return () => { turn.current++ } }, [auto, locate])
  useEffect(() => {
    if (text.trim().length < 2) return setAreas(null)
    const mine = ++turn.current, t = setTimeout(() => void api<{ areas: Area[] }>('/api/area', { text, city }).then(r => { if (turn.current === mine) { setAreas(r.areas); setDown(false) } }, e => { if (turn.current === mine) { setAreas(null); setDown(true); setNote((e as Error).message) } }), 350)
    setFinding(false)
    return () => clearTimeout(t)
  }, [text, city])
  const take = (s: Spot) => { turn.current++; setText(''); setAreas(null); setNote(''); onSpot(s) }
  const found = (a: Area): Spot => ({ lat: a.lat, lng: a.lng, name: `${a.name}, ${a.city}`, address: [...new Set([a.name, ...a.detail.split(', '), a.city])].join(', ') })
  return (
    <div className="spot">
      <p className={`spot-at${spot ? ' set' : ''}`} role="status"><PinIcon size={22} />{finding ? 'Finding you…' : spot ? <span>The rider goes to <b>{spot.name}</b></span> : 'No location yet'}</p>
      <div className="spot-find"><input type="search" value={text} onChange={e => setText(e.target.value)} placeholder="Search for an area" aria-label="Search for an area" maxLength={60} autoComplete="off" enterKeyHint="search" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (areas?.[0]) take(found(areas[0])) } }} /><button type="button" className="btn quiet" disabled={finding} onClick={() => void locate()}>Use my location</button></div>
      {areas && (areas.length ? <ul className="spot-list">{areas.map(a => <li key={`${a.lat},${a.lng}`}><button type="button" onClick={() => take(found(a))}><b>{a.name}</b><small>{a.detail}</small></button></li>)}</ul> : <p className="fine">No area with that name in our six cities.</p>)}
      {note && <p className="fine" role="status">{note}</p>}
      {down && <div className="chips">{CITIES.map(c => <button key={c} type="button" className="chip" onClick={() => take({ ...CITY_CENTRES[c], name: `the centre of ${c}` })}>Centre of {c}</button>)}</div>}
      <p className="fine">Area names from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>. The location sets your delivery time.</p>
    </div>
  )
}
