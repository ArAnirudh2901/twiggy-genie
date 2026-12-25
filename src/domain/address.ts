import { sanitiseMerchantText } from './sanitize'
import type { City } from './types'

/** One thing the map knows near the person, nearest first. */
export interface Nearby { metres: number; inside: boolean; kind: string; building: boolean; name?: string | null; number?: string | null; street?: string | null; locality?: string | null; district?: string | null; postcode?: string | null }
/** A wrong number sends the food to the wrong door, so it needs an exact location. A street needs less, and an area little. */
const EXACT_M = 30, NEXT_DOOR_M = 15, STREET_M = 150, PIN_M = 500

/** Map text is written by strangers, so it is cleaned like any other text from outside. Ward numbers are for the city office and help no rider. */
export const cleanPart = (raw?: string | null) => {
  const s = sanitiseMerchantText(raw ?? '', 60).text.replace(/\s*\(.*$/, '').replace(/[^\p{L}\p{M}\p{N} .,/&'#-]/gu, '').replace(/^ward\s*(no\.?\s*)?\d+\s*/i, '').replace(/^[\s,#.-]+|[\s,-]+$/g, '').replace(/\s+/g, ' ')
  return /\bward$/i.test(s) ? '' : s
}
/** Puts together as much of an address as the map and the accuracy of the location allow. */
export function addressFrom(near: Nearby[], accuracy: number, city: City): { house: string; address: string } {
  const homes = accuracy <= EXACT_M ? near.filter(n => (n.building || n.number) && (n.inside || n.metres <= NEXT_DOOR_M)) : [], home = homes.find(n => n.inside) ?? homes[0]
  const roadOf = (n: Nearby) => (n.kind === 'street' ? n.name : n.street), road = accuracy <= STREET_M ? (home && roadOf(home) ? home : near.find(n => n.metres <= STREET_M && roadOf(n))) : undefined, at = road ?? home ?? near[0]
  const parts: string[] = [], add = (raw?: string | null) => { const s = cleanPart(raw), low = s.toLowerCase(); if (s && !parts.some(p => p.toLowerCase().includes(low) || low.includes(p.toLowerCase()))) parts.push(s) }
  if (home?.building) add(home.name)
  if (road) add(roadOf(road))
  add(at?.locality); add(at?.district)
  if (!parts.length) return { house: '', address: '' }
  const pin = accuracy <= PIN_M ? (at?.postcode ?? '').replace(/\s/g, '') : ''
  return { house: cleanPart(home?.number).slice(0, 20), address: `${parts.join(', ')}, ${city}${/^[1-9]\d{5}$/.test(pin) ? ` ${pin}` : ''}`.slice(0, 140) }
}
