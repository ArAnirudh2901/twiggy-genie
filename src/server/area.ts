import { z } from 'zod'
import { addressFrom, cleanPart, type Nearby } from '@/domain/address'
import { cityAt, CITY_CENTRES, distanceKm } from '@/domain/geo'
import type { City, Point } from '@/domain/types'
import { AppError } from './errors'
import { log } from './log'

/** Asks Photon, a free search over OpenStreetMap. It gets the name of an area, or a spot no more exact than the answer needs, and never who asks. */
const PHOTON = 'https://photon.komoot.io', MOST_KEPT = 2000, KEEP_MS = 24 * 3_600_000, MOST_SHOWN = 6
export interface Area extends Point { name: string; detail: string; city: City }
const text = z.string().nullish()
const answer = z.object({ features: z.array(z.object({
  geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
  properties: z.object({ name: text, locality: text, district: text, suburb: text, city: text, county: text, postcode: text, street: text, housenumber: text, type: text, osm_key: text, extent: z.array(z.number()).length(4).nullish().catch(null) }),
})) })
const seen = new Map<string, { until: number; areas: Area[] }>()

async function photon(path: string) {
  try {
    const res = await fetch(PHOTON + path, { headers: { 'User-Agent': 'food-ordering-demo' }, signal: AbortSignal.timeout(4000) })
    if (!res.ok) throw new Error(`status ${res.status}`)
    return answer.parse(await res.json()).features.map(f => ({ lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0], p: f.properties }))
  } catch (e) { log('warn', 'area search failed', {}, e); throw new AppError('UNAVAILABLE', 'The area search is not answering. Choose your city instead.') }
}
export async function findAreas(text: string, near: City): Promise<Area[]> {
  const q = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60), { lat, lng } = CITY_CENTRES[near]
  if (q.length < 2) return []
  const path = `/api/?${new URLSearchParams({ q, lat: String(lat), lon: String(lng), limit: '15', lang: 'en' })}`, had = seen.get(path)
  if (had && had.until > Date.now()) return had.areas
  const areas = (await photon(path)).flatMap(({ lat, lng, p }): Area[] => {
    const city = cityAt({ lat, lng })
    return city && p.name ? [{ name: p.name, detail: [...new Set([p.locality, p.district, p.suburb, p.city].filter(x => x && x !== p.name))].slice(0, 2).join(', ') || city, lat, lng, city }] : []
  })
  const list = [...new Map(areas.map(a => [`${a.name}|${a.detail}`, a])).values()].slice(0, MOST_SHOWN)
  if (seen.size >= MOST_KEPT) seen.delete(seen.keys().next().value!)
  seen.set(path, { until: Date.now() + KEEP_MS, areas: list })
  return list
}
/** What people call the place at this spot, and as much of its address as the map knows. The spot itself decides the city. Where someone is gets kept nowhere here. */
export async function areaAt(p: Point, accuracy = Infinity): Promise<{ city: City | null; name: string | null; house: string; address: string }> {
  const city = cityAt(p)
  if (!city) return { city: null, name: null, house: '', address: '' }
  const digits = accuracy <= 30 ? 5 : accuracy <= 500 ? 4 : 3
  const found = await photon(`/reverse?${new URLSearchParams({ lat: p.lat.toFixed(digits), lon: p.lng.toFixed(digits), limit: '10', radius: '1', lang: 'en' })}`).catch(() => []), first = found[0]?.p
  const near = found.map(({ lat, lng, p: f }): Nearby => {
    const [west, north, east, south] = f.extent ?? []
    return { metres: distanceKm(p, { lat, lng }) * 1000, inside: west !== undefined && f.osm_key === 'building' && p.lng >= west && p.lng <= east! && p.lat <= north! && p.lat >= south!, kind: f.type ?? '', building: f.osm_key === 'building', name: f.name, number: f.housenumber, street: f.street, locality: f.locality ?? f.suburb, district: f.district, postcode: f.postcode }
  })
  return { city, name: [first?.locality, first?.district, first?.suburb, first?.name].map(cleanPart).find(Boolean) ?? null, ...addressFrom(near, accuracy, city) }
}
