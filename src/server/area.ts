import { z } from 'zod'
import { cityAt, CITY_CENTRES } from '@/domain/geo'
import type { City, Point } from '@/domain/types'
import { AppError } from './errors'
import { log } from './log'

/** Finds areas by name with Photon, a free search over OpenStreetMap. It only ever gets the name of an area or a spot rounded to about 100 metres, never an address or a person. */
const PHOTON = 'https://photon.komoot.io', MOST_KEPT = 2000, KEEP_MS = 24 * 3_600_000, MOST_SHOWN = 6
export interface Area extends Point { name: string; detail: string; city: City }
const answer = z.object({ features: z.array(z.object({ geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }), properties: z.object({ name: z.string().nullish(), locality: z.string().nullish(), district: z.string().nullish(), suburb: z.string().nullish(), city: z.string().nullish(), county: z.string().nullish(), postcode: z.string().nullish() }) })) })
const seen = new Map<string, { until: number; areas: Area[] }>()

async function ask(path: string, one: boolean): Promise<Area[]> {
  const had = seen.get(path)
  if (had && had.until > Date.now()) return had.areas
  let found: z.infer<typeof answer>
  try {
    const res = await fetch(PHOTON + path, { headers: { 'User-Agent': 'food-ordering-demo' }, signal: AbortSignal.timeout(4000) })
    if (!res.ok) throw new Error(`status ${res.status}`)
    found = answer.parse(await res.json())
  } catch (e) { log('warn', 'area search failed', {}, e); throw new AppError('UNAVAILABLE', 'The area search is not answering. Choose your city instead.') }
  const areas = found.features.flatMap(({ geometry: { coordinates: [lng, lat] }, properties: p }): Area[] => {
    const city = cityAt({ lat, lng }), name = one ? (p.locality ?? p.district ?? p.suburb ?? p.name) : p.name
    return city && name ? [{ name, detail: [...new Set([p.locality, p.district, p.suburb, p.city].filter(x => x && x !== name))].slice(0, 2).join(', ') || city, lat, lng, city }] : []
  })
  const list = [...new Map(areas.map(a => [`${a.name}|${a.detail}`, a])).values()].slice(0, MOST_SHOWN)
  if (seen.size >= MOST_KEPT) seen.delete(seen.keys().next().value!)
  seen.set(path, { until: Date.now() + KEEP_MS, areas: list })
  return list
}
export function findAreas(text: string, near: City): Promise<Area[]> {
  const q = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60), { lat, lng } = CITY_CENTRES[near]
  return q.length < 2 ? Promise.resolve([]) : ask(`/api/?${new URLSearchParams({ q, lat: String(lat), lon: String(lng), limit: '15', lang: 'en' })}`, false)
}
/** What people call the place at this spot. The spot itself decides the city, so an answer from outside is not needed for that. */
export async function areaAt(p: Point): Promise<{ city: City | null; name: string | null }> {
  const city = cityAt(p)
  if (!city) return { city: null, name: null }
  const [a] = await ask(`/reverse?${new URLSearchParams({ lat: p.lat.toFixed(3), lon: p.lng.toFixed(3), limit: '1', lang: 'en' })}`, true).catch(() => [])
  return { city, name: a?.name ?? null }
}
