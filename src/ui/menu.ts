import type { BundlePrice } from '@/domain/offers'
import { api } from './api'

export interface Item { id: string; name: string; price: number; veg_type: string; spice: number; eta: number; rating: number; course: string; light: boolean; bundle: BundlePrice | null }
export interface Kitchen { id: string; name: string; cuisine: string; rating: number; km: number; kitchen: 'any' | 'no_meat' | 'pure_veg'; offer: string; dishes: Item[] }
export interface Menu { kitchens: Kitchen[]; hidden: number; no_meat: number; pure_veg: number }
/** The menu is asked for as soon as someone reaches for the tab, and kept until something that decides it changes. */
let held: { key: string; menu: Promise<Menu> } | null = null
export function fetchMenu(key: string): Promise<Menu> {
  if (held?.key === key) return held.menu
  const menu = api<Menu>('/api/browse'), mine = { key, menu }
  held = mine; menu.catch(() => { if (held === mine) held = null })
  return menu
}
