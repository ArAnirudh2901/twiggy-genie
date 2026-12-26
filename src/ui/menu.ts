import type { menuFor } from '@/server/menu'
import { api } from './api'

export type Menu = ReturnType<typeof menuFor>
export type Kitchen = Menu['kitchens'][number]
export type Item = Kitchen['dishes'][number]
let held: { key: string; menu: Promise<Menu> } | null = null
export function fetchMenu(key: string, path = '/api/browse'): Promise<Menu> {
  if (held?.key === key) return held.menu
  const menu = api<Menu>(path), mine = { key, menu }
  held = mine; menu.catch(() => { if (held === mine) held = null })
  return menu
}
