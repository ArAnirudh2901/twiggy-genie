import type { City, Point } from './types'

export const CITY_CENTRES: Record<City, Point> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 }, Mumbai: { lat: 19.076, lng: 72.8777 }, Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 }, Chennai: { lat: 13.0827, lng: 80.2707 }, Pune: { lat: 18.5204, lng: 73.8567 },
}
const ROAD_FACTOR = 1.3
const RIDER_KMPH = 25
const rad = (d: number) => (d * Math.PI) / 180

export function distanceKm(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}
export const travelMinutes = (from: Point, to: Point) => Math.max(3, Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / RIDER_KMPH) * 60))
/** A kitchen cooks a cart in parallel, so the slowest dish sets the prep time. */
export const etaMinutes = (prep: number[], travel: number) => Math.max(0, ...prep) + travel
/** A pin outside the city would make every ETA nonsense, so fall back to the centre. */
export const pinInCity = (city: City, p?: Partial<Point> | null): Point =>
  p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && distanceKm(p as Point, CITY_CENTRES[city]) <= 30 ? { lat: p.lat!, lng: p.lng! } : CITY_CENTRES[city]
