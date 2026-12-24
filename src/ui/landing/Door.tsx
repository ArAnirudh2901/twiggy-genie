'use client'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Greeting } from '@/server/account'
import { api, ApiError, dishName, rupees, STAGES } from '../api'
import { CloseIcon, Katori, PersonIcon, Thinking } from '../art'
import { HERE, keep, kept, known, logOut, SECRET } from '../session'
import type { Mode } from '../Setup'
import { Sheet } from '../Sheet'

const loadSetup = () => import('../Setup').then(m => m.Setup), Setup = dynamic(loadSetup, { ssr: false, loading: () => <Thinking label="One moment" /> })
const TITLE: Partial<Record<Mode, string>> = { login: 'Log in', signup: 'Sign up', guest: 'Order as a guest' }, HIDDEN = 'twiggy-welcome'

/** Log in, sign up and log out on the front page. The page is one static file, so a mark set before the first paint (see layout.tsx) decides which buttons show. */
export function Door({ google }: { google: boolean }) {
  const [mode, setMode] = useState<Mode | null>(null), [menu, setMenu] = useState(false), [hello, setHello] = useState<Greeting | null>(null), [hidden, setHidden] = useState(false), [note, setNote] = useState(''), [busy, setBusy] = useState(false), box = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!document.documentElement.dataset.known) return
    setHidden(!!kept(HIDDEN))
    api<Greeting>('/api/hello', undefined, 'GET', null).then(h => { known(h.member ? 'member' : 'guest'); setHello(h) }, e => { if (e instanceof ApiError && e.status === 401) known(null) })
  }, [])
  useEffect(() => {
    if (!menu) return
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false) }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); button.current?.focus() } }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [menu])
  // A guest has chats that a login would leave behind, and the app explains that. So a guest follows the link instead.
  const enter = (m: Mode) => ({ onPointerEnter: () => void loadSetup(), onClick: (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || document.documentElement.dataset.known) return; e.preventDefault(); setMode(m) } })
  const leave = async () => { setBusy(true); setNote(''); try { await logOut(); setHello(null); setMenu(false); setNote('You are logged out.'); setTimeout(() => setNote(''), 5000) } catch (e) { setNote((e as Error).message) } setBusy(false) }
  const { live, again } = hello ?? {}, order = live ?? again
  return (
    <>
      <a href="/genie?login" className="new" {...enter('login')}>Log in</a><a href="/genie?signup" className="new join-up" {...enter('signup')}>Sign up</a>
      <Link href="/genie" className="back">Open Genie</Link>
      <div className="mine back" ref={box}>
        <button ref={button} className="icon" aria-label="Your account" aria-expanded={menu} aria-controls="mine" onClick={() => setMenu(!menu)}><PersonIcon size={24} /></button>
        {menu && <div id="mine" className="mine-menu">{hello?.name && <p>{hello.name}</p>}<Link href="/genie" className="narrow">Open Genie</Link><Link href="/genie?orders">Your orders</Link><Link href="/genie?profile">Food rules and profile</Link><button disabled={busy} onClick={() => void leave()}>Log out</button></div>}
      </div>
      {note && createPortal(<p className="toast" role="status">{note}</p>, document.body)}
      {order && !hidden && !note && createPortal(
        <aside className="welcome" aria-label="Your last order">
          <Link href={live ? '/genie' : `/genie?again=${order.order_id}`}><Katori name={order.items[0]?.name ?? ''} size={52} /><span><b>{live ? STAGES.find(([s]) => s === live.status)?.[1] : 'Same again?'}</b><small>{order.items.map(i => `${i.quantity > 1 ? `${i.quantity} × ` : ''}${dishName(i.name)}`).join(', ')} from {order.restaurant}{live ? '' : `, ${rupees(order.total)} last time`}</small></span></Link>
          <button className="icon" aria-label="Hide" onClick={() => { keep(HIDDEN, '1'); setHidden(true) }}><CloseIcon /></button>
        </aside>, document.body)}
      {mode && createPortal(<Sheet title={TITLE[mode] ?? 'Log in'} onClose={() => setMode(null)}><Setup key={mode} mode={mode} bare google={google} onMode={setMode} onDone={m => { keep(HERE, null); keep(SECRET, null); known(m?.user.email || mode !== 'guest' ? 'member' : 'guest'); location.assign('/genie') }} /></Sheet>, document.body)}
    </>
  )
}
