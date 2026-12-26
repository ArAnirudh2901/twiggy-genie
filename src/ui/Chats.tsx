'use client'
import { useRef, useState, type ReactNode } from 'react'
import type { ChatRow } from '@/server/chats'
import type { OrderView } from '@/server/commerce'
import { isLive, rupees, STAGES } from './api'
import { MaskIcon, PlusIcon, TrashIcon } from './art'

const ago = (iso: string) => {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60_000)
  if (m < 1) return 'Just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.floor(m / 60)} h ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}
export const stageOf = (o: OrderView) => STAGES.find(([s]) => s === o.status)?.[1] ?? 'Cancelled'

export function Visitor({ children, onSignUp, onLogIn }: { children: ReactNode; onSignUp: () => void; onLogIn: () => void }) {
  return <div className="visitor">{children}<div className="chips"><button className="btn primary" onClick={onSignUp}>Sign up</button><button className="btn quiet" onClick={onLogIn}>Log in</button></div></div>
}
export function Chats({ chats, at, orders, answering, secret, problem, onOpen, onNew, onSecret, onDelete }: { chats: ChatRow[]; at: string; orders: OrderView[]; answering: string[]; secret: string | null; problem: string; onOpen: (id: string) => void; onNew: () => void; onSecret: () => void; onDelete: (id: string) => Promise<void> }) {
  const [sure, setSure] = useState<string | null>(null), top = useRef<HTMLButtonElement>(null), back = useRef(''), shown = chats.filter(c => c.title || c.items || c.order_id || c.id === at)
  const keep = (id: string) => { back.current = id; setSure(null) }
  const about = (c: ChatRow) => {
    const o = orders.find(x => x.order_id === c.order_id)
    if (answering.includes(c.id)) return 'Genie is answering'
    if (c.items) return `${c.restaurant}, ${c.items > 1 ? `${c.items} items, ` : ''}${rupees(c.to_pay)}`
    return isLive(o) ? `${o.restaurant.name}, ${stageOf(o).toLowerCase()}` : ago(c.updated_at)
  }
  return (
    <div className="chats">
      <button ref={top} className="btn primary" onClick={onNew}><PlusIcon />New chat</button>
      {problem && <p className="error" role="alert">{problem}</p>}
      <ul>{secret && <li><button className="chat-row veiled" aria-current={at === secret ? 'true' : undefined} onClick={onSecret}><MaskIcon size={20} /><span><b>Incognito chat</b><small>Not saved</small></span></button></li>}{shown.map(c => {
        const live = c.items > 0 || isLive(orders.find(x => x.order_id === c.order_id)), name = c.title ?? 'New chat'
        return sure === c.id
          ? <li key={c.id} className="sure" role="alertdialog" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); keep(c.id) } }} aria-label={`Delete ${name}`}><p>Delete this chat{c.items ? ' and its tiffin' : ''}? Orders you placed stay.</p><div className="chips"><button className="btn danger" autoFocus onClick={() => void onDelete(c.id).finally(() => { setSure(null); top.current?.focus() })}>Delete</button><button className="btn quiet" onClick={() => keep(c.id)}>Keep</button></div></li>
          : <li key={c.id}><button className="chat-row" aria-current={c.id === at ? 'true' : undefined} onClick={() => onOpen(c.id)}><b>{name}</b><small className={live ? 'live' : undefined}>{about(c)}</small></button>{(c.title || c.items > 0) && <button ref={el => { if (el && back.current === c.id) { back.current = ''; el.focus() } }} className="icon" aria-label={`Delete ${name}`} onClick={() => setSure(c.id)}><TrashIcon size={18} /></button>}</li>
      })}</ul>
      {chats.length >= 50 && <p className="fine">These are your latest 50 chats.</p>}
    </div>
  )
}
