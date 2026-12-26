import type { MouseEvent } from 'react'

export type View = 'menu' | 'chat' | 'orders'
export const PATH: Record<View, string> = { menu: '/menu', chat: '/genie', orders: '/orders' }
export const NAME: Record<View, string> = { menu: 'Menu', chat: 'Ask Genie', orders: 'Orders' }
const VIEWS = Object.keys(PATH) as View[]
export const viewAt = (path: string | null) => VIEWS.find(v => PATH[v] === path)
const elsewhere = (e: MouseEvent) => e.metaKey || e.ctrlKey || e.shiftKey || e.altKey

export function Tabs({ view, onView, onNear }: { view: View; onView: (v: View) => void; onNear?: (v: View) => void }) {
  return <nav className="tabs" aria-label="Ways to order">{VIEWS.map(v => <a key={v} href={PATH[v]} aria-current={view === v ? 'page' : undefined} onPointerEnter={() => onNear?.(v)} onFocus={() => onNear?.(v)} onClick={e => { if (elsewhere(e)) return; e.preventDefault(); onView(v) }}>{NAME[v]}</a>)}</nav>
}
