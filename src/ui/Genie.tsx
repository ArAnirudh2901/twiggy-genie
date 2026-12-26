'use client'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import type { GenieEvent, MoreOrder, OptionCard, PreviewCard } from '@/domain/events'
import { readUtterance } from '@/domain/utterance'
import type { OrderView } from '@/server/commerce'
import type { Invoice } from '@/server/invoice'
import { SmallPrint } from './SmallPrint'
import { ALLERGEN_LABEL, api, ApiError, finishing, fromGoogle, DIET_LABEL, dishName, dishSize, isLive, rupees, scope, sendTurn, type Me, type Verdict } from './api'
import { ChatsIcon, ClockIcon, DownIcon, FoodMark, GiftIcon, Katori, Mark, MaskIcon, MicIcon, PersonIcon, PinIcon, PlugIcon, PlusIcon, SendIcon, Spice, StopIcon, Thinking } from './art'
import { Bill, Checkout } from './Bill'
import { Chats, stageOf, Visitor } from './Chats'
import { invoicePath, Invoices } from './Invoice'
import { fetchMenu } from './menu'
import { tell } from './notify'
import { BILL, CITY, forgetHere, FROM, HERE, keep, kept, known, logOut, SECRET, WANT } from './session'
import { ChangePassword, Setup, type Mode } from './Setup'
import { Sheet } from './Sheet'
import type { DishPick } from './Shop'
import { NAME, PATH, Tabs, viewAt, type View } from './Tabs'
import { Deal, Tiffin } from './Tiffin'
import { useLive } from './useLive'
import { useVoice } from './useVoice'
import type { Wanted } from './Visiting'

const getShop = () => import('./Shop').then(m => m.Shop), getOrders = () => import('./Orders').then(m => m.Orders), wait = () => <main className="browse"><div className="shelves"><Thinking label="One moment" /></div></main>
const Shop = dynamic(getShop, { loading: wait }), Visiting = dynamic(() => import('./Visiting').then(m => m.Visiting), { loading: wait }), Orders = dynamic(getOrders, { loading: wait })
const Connect = dynamic(() => import('./Connect').then(m => m.Connect)), YourData = dynamic(() => import('./YourData').then(m => m.YourData)), Places = dynamic(() => import('./Places').then(m => m.Places)), Approve = dynamic(() => import('./Approve').then(m => m.Approve)), ApproveOrder = dynamic(() => import('./ApproveOrder').then(m => m.ApproveOrder)), Follow = dynamic(() => import('./Follow').then(m => m.Follow)), Invite = dynamic(() => import('./Invite').then(m => m.Invite)), DeleteAccount = dynamic(() => import('./YourData').then(m => m.DeleteAccount))

type ToolLine = Extract<GenieEvent, { type: 'tool' }>
const countOf = (o: MoreOrder) => o.items.map(i => `${i.quantity} × ${dishName(i.name)}`).join(', ')
interface Msg { id: number; who: 'you' | 'genie' | 'news'; text: string; heard?: string[]; tools?: ToolLine[]; options?: OptionCard[]; separate?: OptionCard; more?: MoreOrder[]; invoices?: Invoice[]; papers?: string[]; preview?: PreviewCard; ask?: 'order' | 'cancel'; chips?: string[]; guard?: string; stats?: Extract<GenieEvent, { type: 'done' }>['stats']; failed?: boolean; retry?: () => void }
interface Talk { msgs: Msg[]; cart: Me['cart']; busy: boolean; draft: string; check: boolean; orderId: string | null; incognito: boolean }
interface Clash { dish_id: string; name: string; restaurant: string; quantity?: number; label?: string }
let nextId = 1
function talkFrom(m: Me): Talk {
  const msgs = m.chat.history.map((x): Msg => ({ id: nextId++, who: x.role === 'user' ? 'you' : 'genie', text: x.text, options: x.options?.length ? x.options : undefined, papers: x.invoices })), tail = msgs.at(-1)
  if (tail && m.chat.waiting === 'order' && m.cart.items.length) tail.preview = { cart: m.cart, address: m.user.address, expires_at: '', ask: m.chat.ask, note: m.cart.warnings[0] ?? null }
  if (tail && m.chat.waiting === 'cancel') tail.ask = 'cancel'
  if (tail && m.chat.options.length) tail.options = m.chat.options
  return { msgs, cart: m.cart, busy: false, draft: '', check: false, orderId: m.chat.order_id, incognito: m.chat.incognito }
}
const GOOGLE: Record<string, string> = {
  back: '', kept: 'You are signed up with Google. This chat and its tiffin are still here.', linked: 'You now log in with Google. Your old password is off, and every other browser and app is logged out.',
  cancelled: 'Google login was cancelled.', expired: 'That took too long, or started in another browser. Try again.', busy: 'Too many tries. Wait a few minutes.', failed: 'Google login did not work. Try again, or use your email.',
  taken: 'That email already has a Twiggy account. Log in to it here, with your password if you set one.',
}
const useIso = typeof window === 'undefined' ? useEffect : useLayoutEffect

function Dish({ d, onAdd, busy }: { d: OptionCard; onAdd: () => void; busy: boolean }) {
  return (
    <li className="dish-card">
      <Katori name={d.name} size={64} />
      <div><b><FoodMark type={d.veg_type} />{dishName(d.name)}</b><small>{[dishSize(d.name), d.restaurant].filter(Boolean).join(', ')}</small><span className="facts"><Spice level={d.spice_level} /><span><ClockIcon size={14} />{d.eta_minutes} min</span></span>{d.bundle && <Deal b={d.bundle} />}</div>
      <button className="btn add" onClick={onAdd} disabled={busy} aria-label={`Choose ${d.name} from ${d.restaurant}, ${rupees(d.price)}`}><strong>{rupees(d.price)}</strong>Choose</button>
    </li>
  )
}
const Trace = ({ m }: { m: Msg }) => (!m.tools?.length && !m.heard?.length ? null : (
  <ul className="trace" aria-label="What Genie did">
    {!!m.heard?.length && <li className="heard">Checking for {m.heard.map(h => <span key={h}>{h}</span>)}</li>}
    {m.tools?.map(t => <li key={t.id} className={t.state}><i aria-hidden="true" /><span>{t.label}{t.note ? `: ${t.note}` : ''}</span><code title={t.name}>{t.name}{t.ms !== undefined ? ` ${t.ms} ms` : ''}</code></li>)}
  </ul>
))

export function Genie({ google, start }: { google: boolean; start: View }) {
  const [me, setMe] = useState<Me | null>(null), [talks, setTalks] = useState<Record<string, Talk>>({}), [at, setAt] = useState(''), [secret, setSecret] = useState<string | null>(null), [gate, setGate] = useState(false), [offline, setOffline] = useState(''), [oops, setOops] = useState(''), [sheet, setSheet] = useState<'tiffin' | 'profile' | 'connect' | 'chats' | 'password' | 'login' | 'keep' | 'delete' | 'place' | 'invite' | 'change' | 'approve' | 'follow' | 'bill' | null>(null), [followed, setFollowed] = useState<{ order: OrderView; fresh: boolean } | null>(null), [door, setDoor] = useState<Mode>('guest'), [problem, setProblem] = useState(''), [view, setView] = useState<View>(start), [toast, setToast] = useState<{ text: string } | null>(null), [clash, setClash] = useState<Clash | null>(null), [ending, setEnding] = useState(false)
  const here = useRef(''), book = useRef(talks), opening = useRef(0), locks = useRef(new Set<string>()), seen = useRef(new Map<string, string>()), log = useRef<HTMLDivElement>(null), stick = useRef(true), field = useRef<HTMLTextAreaElement>(null), spoken = useRef(false)
  book.current = talks
  const talk = talks[at], msgs = talk?.msgs ?? [], busy = talk?.busy ?? false, last = msgs.findLast(m => m.who !== 'news')
  const edit = (id: string, f: (t: Talk) => Partial<Talk>) => setTalks(ts => (ts[id] ? { ...ts, [id]: { ...ts[id], ...f(ts[id]) } } : ts))
  const post = (id: string, text: string) => { edit(id, t => ({ msgs: [...t.msgs, { id: nextId++, who: 'news', text }] })); setToast({ text }) }
  const turnTo = useCallback((v: View, how: 'pushState' | 'replaceState' = 'pushState') => { setView(v); if (location.pathname !== PATH[v] || (how === 'replaceState' && location.search)) history[how](null, '', PATH[v]) }, [])

  const moved = (o: OrderView) => {
    const was = seen.current.get(o.order_id); seen.current.set(o.order_id, o.status)
    if (!was || was === o.status) return
    const [id, t] = Object.entries(book.current).find(([, t]) => t.orderId === o.order_id) ?? [here.current]
    post(id, `${o.restaurant.name}: ${stageOf(o).toLowerCase()}`)
    if (!t?.incognito && !book.current[here.current]?.incognito) void tell(stageOf(o), `${o.restaurant.name}, ${rupees(o.total)}`).catch(() => {})
  }
  const load = useCallback(async (id: string | null, open = false, ready?: Me): Promise<Me | null> => {
    const mine = open ? ++opening.current : 0
    try {
      const m = ready ?? (await api<Me>('/api/me', undefined, 'GET', id)), c = m.chat
      setTalks(ts => ({ ...ts, [c.id]: ts[c.id] && !open ? { ...ts[c.id]!, cart: m.cart, orderId: c.order_id } : talkFrom(m) }))
      if (open && mine === opening.current) { here.current = scope.chat = c.id; setAt(c.id); keep(HERE, c.id); stick.current = true; if (c.incognito) { setSecret(c.id); keep(SECRET, c.id) } }
      if (here.current === c.id) setMe(was => ({ ...m, ideas: open || !was ? m.ideas : was.ideas }))
      m.orders.forEach(moved)
      known(m.user.email ? 'member' : 'guest'); setGate(false); setOffline(''); return m
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { known(null); setGate(true) }
      else if (e instanceof ApiError && e.code === 'CHAT_GONE' && id) return forget(id, 'That chat has closed, so here is your latest one.')
      else setOffline((e as Error).message)
      return null
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const forget = async (id: string, why = '') => {
    setTalks(({ [id]: _, ...rest }) => rest); if (kept(SECRET) === id) { keep(SECRET, null); setSecret(null) } if (kept(HERE) === id) keep(HERE, null)
    if (here.current && here.current !== id) return load(here.current)
    const m = await load(null, true); if (m && why) post(m.chat.id, why); return m
  }
  const go = async (id: string, show = true, ready?: Me) => {
    voice.cancel(); setSheet(null); setOops(''); setEnding(false); if (show) turnTo('chat')
    if (!book.current[id]) return void (await load(id, true, ready))
    if (book.current[here.current]?.incognito && id !== here.current) setMe(m => m && { ...m, orders: [] })
    opening.current++; here.current = scope.chat = id; setAt(id); keep(HERE, id); stick.current = true; await load(id, false, ready)
  }
  const fresh = async (incognito = false, show = true) => {
    if (incognito && secret) { await go(secret, show); return secret }
    const m = await api<Me & { id: string }>('/api/chats', { incognito, used: Object.keys(book.current).filter(k => book.current[k]!.msgs.some(m => m.who === 'you')).slice(-50) }, 'POST', null), { id } = m; await go(id, show, m)
    if (show && matchMedia('(pointer: fine)').matches) field.current?.focus()
    return id
  }
  const refill = async (order: string, chat: string, full: boolean) => {
    const id = full ? await fresh(false, false) : chat, r = await api<{ cart: Me['cart']; skipped: string[] }>('/api/reorder', { order_id: order }, 'POST', id)
    edit(id, () => ({ cart: r.cart }))
    return { id, note: r.skipped.length ? `Added, except ${r.skipped.join(', ')}.` : 'Your order is back in the tiffin.' }
  }
  const taste = async (dish_id: string, verdict: Verdict | null) => { const t = await api<Pick<Me['user'], Verdict>>('/api/taste', { dish_id, verdict }, 'PUT'); setMe(m => m && { ...m, user: { ...m.user, ...t } }) }
  const follow = (order: OrderView, fresh = false) => { setFollowed({ order, fresh }); setSheet('follow') }
  const tryTo = (work: Promise<unknown>) => void work.then(() => setOops(''), e => setOops((e as Error).message))
  const remove = async (id: string) => {
    try { await api(`/api/chats/${id}`, undefined, 'DELETE', null) } catch (e) { if (!(e instanceof ApiError && e.code === 'CHAT_GONE')) { setOops((e as Error).message); return false } }
    setEnding(false); await forget(id); return true
  }

  const run = useCallback(async (input: object, label: string, id = here.current) => {
    if (locks.current.has(id)) return
    locks.current.add(id); if (id === here.current) { stick.current = true; turnTo('chat') }
    const mine = nextId++, aloud = spoken.current, patch = (f: (m: Msg) => Partial<Msg>) => edit(id, t => ({ msgs: t.msgs.map(m => (m.id === mine ? { ...m, ...f(m) } : m)) }))
    const you = nextId++; edit(id, t => ({ busy: true, msgs: [...t.msgs.map(m => (m.chips ? { ...m, chips: undefined } : m)), { id: you, who: 'you', text: label }, { id: mine, who: 'genie', text: '' }] }))
    let said = '', want: 'place' | 'approve' | 'change' | 'keep' | 'login' | null = null
    try {
      await sendTurn(id, input, e => {
        switch (e.type) {
          case 'heard': return patch(() => ({ heard: e.items }))
          case 'tool': return patch(m => ({ tools: m.tools?.some(t => t.id === e.id) ? m.tools.map(t => (t.id === e.id ? e : t)) : [...(m.tools ?? []), e] }))
          case 'text': said += e.delta; return patch(m => ({ text: m.text + e.delta }))
          case 'options': return patch(() => ({ options: e.dishes }))
          case 'separate': return patch(() => ({ separate: e.dish }))
          case 'invoices': return patch(() => ({ invoices: e.invoices }))
          case 'more': return patch(() => ({ more: e.orders }))
          case 'place': want = 'place'; return
          case 'login': want = e.how === 'signup' ? 'keep' : 'login'; if (e.how === 'signup') keep(BILL, '1'); return
          case 'approve': want = 'approve'; return
          case 'compare': want = 'change'; return
          case 'cart': return edit(id, () => ({ cart: e.cart }))
          case 'preview': edit(id, () => ({ cart: e.preview.cart })); return patch(() => ({ preview: e.preview }))
          case 'order':
            if (e.order.status === 'CANCELLED') seen.current.set(e.order.order_id, e.order.status)
            if (e.placed) edit(id, () => ({ orderId: e.order.order_id }))
            if (id === here.current) setMe(m => m && { ...m, orders: [e.order, ...m.orders.filter(o => o.order_id !== e.order.order_id)] })
            return patch(m => ({ ask: e.order.can_cancel ? 'cancel' : m.ask }))
          case 'chips': return patch(() => ({ chips: e.items }))
          case 'guard': return patch(() => ({ guard: e.note }))
          case 'done': return patch(() => ({ stats: e.stats }))
          case 'error': return patch(() => ({ text: e.message, failed: true }))
        }
      })
      if (aloud && id === here.current) voice.speak(said)
    } catch (e) { if (e instanceof ApiError && e.status === 401) setGate(true); patch(() => ({ text: (e as Error).message, failed: true, retry: () => { edit(id, t => ({ msgs: t.msgs.filter(m => m.id !== mine && m.id !== you) })); void run(input, label, id) } })) }
    locks.current.delete(id); edit(id, () => ({ busy: false })); await load(id); if (id !== here.current) void load(here.current); else if (want) setSheet(want)
  }, [load, turnTo]) // eslint-disable-line react-hooks/exhaustive-deps
  const setDraft = (draft: string, check = false) => edit(here.current, () => ({ draft, check }))
  const send = useCallback((raw: string, id = here.current) => { const text = raw.trim(); if (!text || locks.current.has(id)) return; edit(id, () => ({ draft: '', check: false })); void run({ text }, text, id) }, [run])
  const voice = useVoice((t, final) => {
    // A misheard yes must not place or cancel an order, so it waits in the text box.
    const hold = busy || ((!!last?.preview || !!last?.ask) && readUtterance(t).affirm)
    if (final && !hold) { spoken.current = true; send(t) } else { setDraft(t, final); if (final) field.current?.focus() }
  })

  useEffect(() => { const arrive = () => {
    const link = new URLSearchParams(location.search), again = link.get('again'), said = link.get('google') ?? '', fine = said === 'back' || said === 'kept' || said === 'linked', trouble = fine || said === 'new' ? '' : (GOOGLE[said] ?? ''), way = link.has('login') || trouble ? 'login' : link.has('signup') ? 'signup' : null
    if (said === 'new') setDoor('google'); else if (way) setDoor(way)
    const back = said ? viewAt(kept(FROM)) : undefined, onward = link.has('orders') ? 'orders' : said === 'new' ? undefined : back
    if (said && said !== 'new') keep(FROM, null)
    if (onward) turnTo(onward, 'replaceState')
    if (!document.documentElement.dataset.known) setGate(true)
    if (way || again || link.has('orders') || link.has('profile') || link.has('place') || link.has('invite') || link.has('change') || link.has('approve') || link.has('order') || link.has('brought') || said && said !== 'new') history.replaceState(null, '', location.pathname)
    setProblem(trouble)
    if (said === 'back' || said === 'linked') { keep(HERE, null); keep(SECRET, null) }
    setSecret(kept(SECRET)); void load(kept(HERE), true).then(m => { if (!m) return; if (link.has('brought')) post(m.chat.id, 'You are logged in. This chat and its tiffin came with you.'); resumeBill(m); if (way && !m.user.email) setSheet(way === 'login' ? 'login' : 'keep'); else if (link.has('profile')) setSheet('profile'); else if (link.has('place')) setSheet('place'); else if (link.has('invite')) setSheet('invite'); else if (link.has('change') && !m.change || link.has('approve') && !m.approval) post(m.chat.id, 'That request has ended. Ask your app to send it again.'); const wanted = link.get('order'); if (wanted) tryTo(api<{ orders: OrderView[] }>(`/api/orders/live?ids=${encodeURIComponent(wanted)}`, undefined, 'GET', null).then(({ orders: [o] }) => { if (o) follow(o); else post(m.chat.id, 'No order of yours has that number.') })); if (again) tryTo(refill(again, m.chat.id, !!m.cart.items.length).then(({ id, note }) => { post(id, note); if (matchMedia('(max-width: 900px)').matches) setSheet('tiffin') })); if (fine && GOOGLE[said]) post(m.chat.id, GOOGLE[said]!); if (said === 'new') history.replaceState(null, '', location.pathname); void first(m) })
  }; if (finishing()) void fromGoogle().then(arrive); else arrive()
  }, [load]) // eslint-disable-line react-hooks/exhaustive-deps
  const resumeBill = (m: Me) => { const where = kept(BILL); if (!where || !m.user.email) return; keep(BILL, null); if (!m.cart.items.length) return; if (where === PATH.menu) openBill(m.user.pinned); else void run({ action: 'bill' }, 'Show my bill', m.chat.id) }
  const billing = useRef(false), openBill = (pinned: boolean) => { billing.current = true; setSheet(pinned ? 'bill' : 'place') }
  const first = async (m: Me) => {
    let code: string | null = null; try { code = localStorage.getItem('twiggy-ref') } catch {}
    if (code && m.user.email) {
      const drop = () => { try { localStorage.removeItem('twiggy-ref') } catch {} }
      await api<{ from: string }>('/api/referral', { code }, 'POST', null).then(r => { drop(); post(m.chat.id, `${r.from} invited you. They get a coupon when your first order arrives.`) }, e => { if (e instanceof ApiError && e.status > 0 && e.status < 500 && e.status !== 429) { drop(); post(m.chat.id, e.message) } })
    }
    const w = kept(WANT); keep(WANT, null)
    if (w) {
      const d = JSON.parse(w) as Wanted
      if (m.cart.items.length && m.cart.restaurant?.name !== d.restaurant) setClash({ dish_id: d.id, name: d.name, restaurant: d.restaurant, quantity: d.quantity })
      else await api<Me['cart']>('/api/v1/cart', { dish_id: d.id, quantity: d.quantity, mode: 'set' }, 'POST', m.chat.id).then(cart => { edit(m.chat.id, () => ({ cart })); post(m.chat.id, `${dishName(d.name)} is in your tiffin.`) }, e => post(m.chat.id, (e as Error).message))
    }
    const t = kept('twiggy-first'), city = kept(CITY); keep('twiggy-first', null); keep(CITY, null)
    if (!t && !city) return
    const id = t && (m.chat.history.length || m.cart.items.length || m.chat.incognito) ? await fresh().catch(() => m.chat.id) : m.chat.id
    if (city && city !== m.user.city) post(id, `Ordering in ${m.user.city}, where your address is. Add a delivery address there to order in ${city}.`)
    if (t) send(t, id)
  }
  useIso(() => { const el = log.current; if (el && stick.current && msgs.length) el.scrollTop = el.scrollHeight }, [msgs, busy, at])

  const liveIds = (me?.orders ?? []).filter(isLive).map(o => o.order_id).sort().join()
  useLive(liveIds, orders => { orders.forEach(moved); setMe(m => m && { ...m, orders: m.orders.map(x => orders.find(o => o.order_id === x.order_id) ?? x) }) })
  useEffect(() => {
    let last = Date.now()
    const back = () => { if (document.hidden) { last = Date.now(); return } if (Date.now() - last > 5000 && here.current && !locks.current.has(here.current)) void load(here.current) }
    document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back)
  }, [load])
  const changeId = me?.change?.id, approvalId = me?.approval?.id, shown = useRef(new Set<string>())
  useEffect(() => {
    const seen = shown.current
    if (approvalId && !seen.has(approvalId)) { seen.add(approvalId); if (changeId && sheet === 'change') seen.delete(changeId); setSheet('approve') }
    else if (changeId && !seen.has(changeId) && sheet !== 'approve' && sheet !== 'follow') { seen.add(changeId); setSheet('change') }
  }, [changeId, approvalId, sheet])
  const soonest = (me?.orders ?? []).find(isLive), title = soonest && !talk?.incognito ? `${stageOf(soonest)}: ${soonest.restaurant.name}` : `${view === 'orders' ? 'Your orders' : NAME[view]} | Twiggy`
  useEffect(() => { document.title = title }, [title])
  useEffect(() => { const back = () => { const v = viewAt(location.pathname); if (v) { billing.current = false; setSheet(null); setClash(null); setView(v) } }; addEventListener('popstate', back); return () => removeEventListener('popstate', back) }, [])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t) }, [toast])

  const enter = (ready?: Me) => { const back = viewAt(kept(FROM)); if (door === 'google') { keep(FROM, null); if (back) turnTo(back, 'replaceState'); else history.replaceState(null, '', location.pathname) } void load(null, true, ready).then(m => { if (m) void first(m) }) }
  if (gate && view === 'menu' && door === 'guest') return <Visiting google={google} onView={turnTo} onIn={enter} onAsk={text => { keep('twiggy-first', text); turnTo('chat') }} />
  const ask = view === 'orders' && door === 'guest' ? 'login' : door
  if (gate) return <main className="gate"><Setup key={ask} mode={ask} google={google} problem={problem} onMode={m => { setProblem(''); if (m === 'guest' && view === 'orders') turnTo('menu'); setDoor(m) }} onDone={enter} /></main>
  if (!me || !talk) return <main className="gate">{offline ? <div className="setup"><p className="error" role="alert">{offline}</p><button className="btn primary" onClick={() => void load(kept(HERE), true)}>Try again</button></div> : <Thinking label="Opening your tiffin" />}</main>
  const { cart, incognito } = talk, waiting = !!last?.preview && last.who === 'genie', count = cart.items.reduce((s, i) => s + i.quantity, 0), live = me.orders.filter(isLive), own = live.find(o => o.order_id === talk.orderId) ?? null, others = live.filter(o => o !== own), next = own ?? others[0], untouched = !msgs.some(m => m.who !== 'news')
  const setCart = (c: Me['cart']) => edit(at, () => ({ cart: c })), setQty = (dishId: string, name: string, quantity: number) => void run({ action: 'set', dishId, quantity }, quantity ? `Make it ${quantity} × ${dishName(name)}` : `Remove ${dishName(name)}`)
  const quietSet = (dish_id: string, _: string, quantity: number) => { edit(at, () => ({ busy: true })); void api<Me['cart']>('/api/v1/cart', { dish_id, quantity, mode: 'set' }).then(c => { setCart(c); setOops('') }, e => { setOops((e as Error).message); return load(at) }).finally(() => edit(at, () => ({ busy: false }))) }
  const member = !!me.user.email, join = () => setSheet('keep'), logIn = () => setSheet('login')
  const logOutButton = <button className="btn quiet" onClick={() => tryTo(logOut().then(() => location.assign('/')))}>Log out</button>
  const clashes = (restaurant: string) => cart.items.length > 0 && cart.restaurant?.name !== restaurant
  const choose = (d: { dish_id: string; name: string; restaurant: string }, label = dishName(d.name)) => { if (clashes(d.restaurant)) setClash({ dish_id: d.dish_id, name: d.name, restaurant: d.restaurant, label }); else void run({ action: 'add', dishId: d.dish_id }, label) }
  const setHere = async (d: DishPick, quantity: number) => {
    const ask = () => { setClash({ dish_id: d.id, name: d.name, restaurant: d.restaurant, quantity }); return '' }
    if (quantity && clashes(d.restaurant)) return ask()
    try { setCart(await api<Me['cart']>('/api/v1/cart', { dish_id: d.id, quantity, mode: 'set' })) } catch (e) { if (!(e instanceof ApiError && e.code === 'DIFFERENT_RESTAURANT')) throw e; await load(at); return ask() }
    return quantity ? `${quantity} × ${dishName(d.name)} in your tiffin.` : `${dishName(d.name)} removed.`
  }
  const settle = async (c: Clash, apart: boolean) => {
    setClash(null)
    const id = apart ? await fresh(false, !c.quantity) : at
    if (!c.quantity) return void run({ action: 'add', dishId: c.dish_id }, c.label ?? dishName(c.name), id)
    const next = await api<Me['cart']>('/api/v1/cart', { dish_id: c.dish_id, quantity: c.quantity, replace_cart: !apart }, 'POST', id); edit(id, () => ({ cart: next }))
  }
  const startAnother = async (message: number, o: MoreOrder) => {
    const from = at, id = await fresh()
    for (const i of o.items) await api<Me['cart']>('/api/v1/cart', { dish_id: i.dish_id, quantity: i.quantity }, 'POST', id)
    edit(from, t => ({ msgs: t.msgs.map(m => (m.id === message ? { ...m, more: m.more?.filter(x => x !== o) } : m)) }))
    void run({ action: 'bill' }, countOf(o), id)
  }
  const home = (o: OrderView) => { const c = me.chats.find(c => c.order_id === o.order_id && c.id !== at); return c && (() => tryTo(go(c.id))) }
  const rows = me.chats.map(c => { const t = talks[c.id]; return t ? { ...c, title: c.title ?? (t.cart.items[0] ? dishName(t.cart.items[0].name) : t.msgs.find(m => m.who === 'you')?.text) ?? null, items: t.cart.items.reduce((s, i) => s + i.quantity, 0), to_pay: t.cart.to_pay, restaurant: t.cart.restaurant?.name ?? null, order_id: t.orderId } : c })
  const trouble = oops || offline, list = (problem: string) => !member ? <div className="chats"><Visitor onSignUp={join} onLogIn={logIn}><h2>You are not logged in</h2><p>This chat ends when you close the tab. With an account your chats stay, and you can place orders and open invoices.</p></Visitor>{problem && <p className="error" role="alert">{problem}</p>}{(!untouched || count > 0) && <button className="btn quiet" disabled={busy} onClick={() => void remove(at).then(ok => { if (ok) setSheet(null) })}><PlusIcon />Start over</button>}</div> : <Chats chats={rows} at={at} orders={me.orders} answering={Object.keys(talks).filter(id => talks[id]!.busy && id !== at)} secret={secret} problem={problem} onOpen={id => tryTo(go(id))} onNew={() => tryTo(fresh())} onSecret={() => tryTo(fresh(true))} onDelete={async id => { await remove(id) }} />
  const tiffin = <Tiffin key={at} cart={cart} order={own} others={others} incognito={incognito} busy={busy} waiting={waiting && view === 'chat'} onCart={() => void load(at)} onSet={view === 'chat' ? setQty : quietSet} onCheckout={() => { if (view !== 'chat' && cart.eta_minutes !== null) return openBill(me.user.pinned); setSheet(null); send('Show my cart') }} onCancel={() => { if (view !== 'chat' && own) return follow(own); setSheet(null); send('Cancel my order') }} onOther={o => home(o) ?? (() => follow(o))} />
  const menuKey = JSON.stringify([me.user.diet, me.user.allergens, me.user.city, me.user.kitchen, me.user.lat, at, msgs.length])
  const tonight = incognito ? undefined : me.plan.find(d => d.day === me.today && d.fits)
  const peek = <button className="peek" onClick={() => setSheet('tiffin')}><Mark size={26} /><span>{count ? `${count} ${count === 1 ? 'item' : 'items'}, ${rupees(cart.to_pay)}` : next ? stageOf(next) : 'Tiffin is empty'}</span><b>Open tiffin</b></button>
  const submit = (e: FormEvent) => { e.preventDefault(); spoken.current = false; send(talk.draft) }
  const near = (v: View) => { if (v === 'menu') { void getShop(); void fetchMenu(menuKey) } else if (v === 'orders') void getOrders() }, again = async (id: string) => (await refill(id, at, cart.items.length > 0)).note
  return (
    <div className={`app${incognito ? ' hushed' : ''}${view === 'chat' ? '' : ' shop'}`}>
      <header className="bar">{view === 'chat' && <button className="icon open-chats" onClick={() => setSheet('chats')} aria-label="Chats"><ChatsIcon /></button>}<Link href="/" prefetch={false} className="brand"><Mark size={34} /><span>Twiggy</span></Link><Tabs view={view} onView={turnTo} onNear={near} /><button className="to" onClick={() => setSheet('place')} aria-label={me.user.pinned ? `Delivering to ${me.user.address}. Change` : 'Set the delivery address'}><PinIcon size={20} /><span><b>{me.user.pinned ? (me.user.recipient ?? me.user.address) : me.user.city}</b><small>{!me.user.pinned ? 'Add your address' : me.user.recipient ? me.user.address : me.user.city}</small></span><DownIcon size={16} /></button><p className="who">{me.user.diet === 'nonveg' ? 'Everything' : DIET_LABEL[me.user.diet]}{me.user.allergens.length ? `, no ${me.user.allergens.map(a => (ALLERGEN_LABEL[a] ?? a).toLowerCase()).join(', ')}` : ''}</p>{!member && <div className="enter"><button className="btn" onClick={logIn}>Log in</button><button className="btn" onClick={join}>Sign up</button></div>}<button className="icon" onClick={() => setSheet('profile')} aria-label="Profile and settings"><PersonIcon /></button></header>
      {view === 'chat' && <aside className="chatlist" aria-label="Chats">{list('')}</aside>}
      {view === 'menu' && <Shop key={at} me={me} cart={cart} city={me.user.city} menuKey={menuKey} onPlan={plan => setMe(m => m && { ...m, plan })} onTonight={d => tryTo(setHere({ id: d.dish_id, name: d.name, restaurant: d.restaurant }, (cart.items.find(i => i.dish_id === d.dish_id)?.quantity ?? 0) + 1).then(text => { if (text) setToast({ text }) }))} onSet={setHere} onAsk={send} onAgain={async id => { const text = await again(id); setToast({ text }); return text }} onTaste={taste}>{peek}</Shop>}
      {view === 'orders' && (member ? <Orders me={me} onAgain={again} onTaste={taste} onAsk={() => turnTo('chat')} onMenu={() => turnTo('menu')} onFollow={o => follow(o)}>{peek}</Orders> : <main className="browse"><div className="shelves"><Visitor onSignUp={join} onLogIn={logIn}><h1>Your orders</h1><p>Log in to follow an order, order again or open an invoice.</p></Visitor></div>{peek}</main>)}
      <main className="chat" hidden={view !== 'chat'}>
        {incognito && <div className="hush" role="status"><MaskIcon size={24} />{ending ? <><p>{own ? `Order ${own.order_id} is still on its way. Keep that number, because only it finds the order again, at the end of your Orders page.` : 'The food in this tiffin goes too.'}</p><button className="btn danger" disabled={busy} onClick={() => void remove(at)}>End and erase</button><button className="btn quiet" onClick={() => setEnding(false)}>Stay</button></> : <><p><b>Incognito.</b> <span>This chat is not saved to your list.</span></p><button className="btn quiet" disabled={busy} onClick={() => (own || count ? setEnding(true) : void remove(at))}>{untouched && !count ? 'Turn off' : 'End and erase'}</button></>}</div>}
        {member && !incognito && untouched && <button className="btn quiet veil" onClick={() => tryTo(fresh(true))}><MaskIcon />Incognito</button>}
        <div className="log" ref={log} role="log" aria-live="polite" aria-busy={busy} onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
          {untouched && (incognito
            ? <div className="empty"><h1>An order that stays out of your history</h1><p>This chat and its order stay out of your chats, past orders, usual dishes and savings, and apps you connected cannot list them. It closes when you end it, or after an hour unused.</p><p className="fine">The kitchen and the rider still get the order, Twiggy keeps a record of it for refunds, and the AI still reads what you type. Incognito orders do not count towards your ₹75 off.</p></div>
            : <div className="empty"><h1>What are you in the mood for this {me.ideas.part}?</h1><p>Say it the way you would to a friend, in English or Hinglish. Add a budget, a time or anything to avoid.</p><div className="chips">{me.ideas.chips.map(c => <button key={c} className="chip" onClick={() => send(c)}>{c}</button>)}</div>{tonight && <button className="smart" disabled={busy} onClick={() => choose(tonight)}><Katori name={tonight.name} size={40} /><span><b>{dishName(tonight.name)}</b><small>On your plan for tonight, {rupees(tonight.to_pay)} from {tonight.restaurant}</small></span></button>}</div>)}
          {msgs.map(m => {
            const live = m === last && m.who === 'genie'
            return m.who === 'news' ? <p key={m.id} className="news"><Mark size={20} />{m.text}</p> : m.who === 'you' ? <p key={m.id} className="you">{m.text}</p> : (
              <article key={m.id} className={`genie${m.failed ? ' failed' : ''}`}>
                <Trace m={m} />
                {m.guard && <p className="guard">{m.guard}</p>}
                {m.text ? <p className="say">{m.text}</p> : live && busy && <Thinking label={m.tools?.length ? 'Choosing a dish' : 'Reading your order'} />}
                {m.options && <ul className="dishes">{m.options.map(d => <Dish key={d.dish_id} d={d} busy={busy} onAdd={() => choose(d, `${dishName(d.name)} from ${d.restaurant}`)} />)}</ul>}
                {live && !busy && m.separate && !incognito && <button className="smart" onClick={() => !member ? join() : tryTo(settle({ ...m.separate!, label: `${dishName(m.separate!.name)} from ${m.separate!.restaurant}` }, true))}><Katori name={m.separate.name} size={40} /><span><b>Order {dishName(m.separate.name)} separately</b><small>{rupees(m.separate.price)} from {m.separate.restaurant}, in a chat of its own</small></span><PlusIcon size={18} /></button>}
                {live && !busy && !incognito && m.more?.map(o => <button key={o.restaurant} className="smart" onClick={() => !member ? join() : tryTo(startAnother(m.id, o))}><Katori name={o.items[0]!.name} size={40} /><span><b>Order {countOf(o)} separately</b><small>{rupees(o.price)} from {o.restaurant}, in a chat of its own</small></span><PlusIcon size={18} /></button>)}
                {m.invoices && <Invoices list={m.invoices} />}
                {m.papers && <div className="chips">{m.papers.map(id => <a key={id} className="btn quiet" href={invoicePath(id)} target="_blank" rel="noopener">Open invoice {id}</a>)}</div>}
                {m.preview && <Bill member={member} p={m.preview} active={live} busy={busy} onYes={() => { if (member) return void run({ action: 'confirm' }, 'Yes, place it'); keep(BILL, '1'); join() }} onNo={() => void run({ action: 'decline' }, 'Not now')} onSet={setQty} onPlace={() => setSheet('place')} />}
                {live && !busy && m.ask === 'cancel' && m.text.includes('?') && <div className="chips"><button className="btn danger" onClick={() => void run({ action: 'confirm' }, 'Yes, cancel it')}>Yes, cancel it</button><button className="btn quiet" onClick={() => void run({ action: 'decline' }, 'Keep my order')}>Keep my order</button></div>}
                {live && m.chips && <div className="chips">{m.chips.map(c => <button key={c} className="chip" disabled={busy} onClick={() => send(c)}>{c}</button>)}</div>}
                {m.retry && <button className="btn quiet" onClick={m.retry}>Send again</button>}
                {m.stats && <p className="stats">{(m.stats.ms / 1000).toFixed(m.stats.ms < 100 ? 2 : 1)} s{m.stats.llm_calls ? `, ${m.stats.llm_calls} AI ${m.stats.llm_calls === 1 ? 'call' : 'calls'}` : ', no AI needed'}</p>}
              </article>
            )
          })}
        </div>
        <div className="dock">
          {peek}
          {(voice.problem || trouble) && <p className="error" role="alert">{voice.problem || trouble}</p>}
          {talk.check && talk.draft && !voice.listening && <p className="fine" role="status">Check what I heard, then send it.</p>}
          {voice.listening && <p className="fine" role="status">{voice.state === 'writing' ? 'Writing down what you said…' : voice.heard ? 'I can hear you. Pause when you are done.' : voice.using ? `Listening on ${voice.using}. Your voice goes to an AI company to be turned into text.` : 'Opening the microphone. If your browser asks, allow it.'}</p>}
          <form className="composer" onSubmit={submit}>
            <label htmlFor="say" className="sr">Message Genie</label>
            <textarea id="say" ref={field} rows={1} maxLength={1500} value={talk.draft} placeholder={voice.state === 'writing' ? 'One moment…' : voice.listening ? 'Listening…' : waiting ? 'Yes, or change it' : voice.supported ? 'Type or speak' : 'Type your order'} onChange={e => setDraft(e.target.value, talk.check)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); spoken.current = false; send(talk.draft) } }} enterKeyHint="send" />
            {voice.supported && <button type="button" ref={voice.mic} className={`icon mic${voice.listening ? ' on' : ''}`} onClick={voice.listening ? voice.stop : voice.start} disabled={busy} aria-pressed={voice.listening} aria-label={voice.state === 'writing' ? 'Cancel' : voice.listening ? 'Stop listening' : 'Speak your order'}>{voice.listening ? <StopIcon /> : <MicIcon />}</button>}
            <button className="icon send" disabled={busy || !talk.draft.trim()} aria-label="Send"><SendIcon /></button>
          </form>
        </div>
      </main>
      <aside className="side" aria-label="Your tiffin">{tiffin}</aside>
      <div role="status">{view !== 'chat' && !trouble && toast && <p className="toast">{toast.text}</p>}</div>
      {view !== 'chat' && trouble && <p className="toast bad" role="alert">{trouble}<button className="undo" onClick={() => { setOops(''); if (offline) void load(at) }}>{offline ? 'Try again' : 'Close'}</button></p>}
      {clash && <Sheet title={incognito || !member ? 'One kitchen at a time' : 'Two kitchens, two orders'} onClose={() => setClash(null)}>
        <p>This tiffin has food from {cart.restaurant?.name}. {dishName(clash.name)} comes from {clash.restaurant}, and one order comes from one kitchen.</p>
        <div className="sheet-foot">{member && !incognito && <button className="btn primary" onClick={() => tryTo(settle(clash, true))}>Order it separately</button>}<button className={`btn ${incognito || !member ? 'primary' : 'quiet'}`} onClick={() => tryTo(settle(clash, false))}>Empty this tiffin and add it</button><button className="btn quiet" onClick={() => setClash(null)}>Keep my tiffin as it is</button></div>
      </Sheet>}
      {sheet === 'chats' && <Sheet title="Chats" onClose={() => setSheet(null)}>{list(trouble)}</Sheet>}
      {sheet === 'tiffin' && <Sheet title="Your tiffin" onClose={() => setSheet(null)}>{tiffin}</Sheet>}
      {sheet === 'profile' && <Sheet title="Your profile" onClose={() => setSheet(null)}>{member ? <div className="whoami"><p>Logged in as <b>{me.user.email}</b></p>{logOutButton}</div> : <Visitor onSignUp={join} onLogIn={logIn}><p>You are not logged in. You can browse, ask Genie and see a bill. To place an order, sign up or log in.</p></Visitor>}<Setup mode="edit" me={me} onDone={() => { setSheet(null); void load(at) }} /><div className="sheet-foot"><button className="btn quiet" onClick={() => setSheet('place')}><PinIcon />Delivery address</button>{member ? <><button className="btn quiet" onClick={() => setSheet('invite')}><GiftIcon />Invite friends, get ₹200 each</button><button className="btn quiet" onClick={() => setSheet('connect')}><PlugIcon />Use Twiggy in your AI app</button>{me.user.by_google ? <p className="fine">You log in with Google.</p> : <button className="btn quiet" onClick={() => setSheet('password')}>Change password</button>}</> : <button className="btn quiet risky" onClick={() => tryTo(api('/api/me', {}, 'DELETE').then(() => { forgetHere(); location.replace('/') }))}>Leave and erase this visit</button>}</div>{member && <YourData me={me} onNote={t => { setSheet(null); post(at, t) }} onDelete={() => setSheet('delete')} />}<SmallPrint /></Sheet>}
      {sheet === 'delete' && <Sheet title="Delete my account" onClose={() => setSheet(null)}><DeleteAccount me={me} onDone={() => { forgetHere(); location.replace('/') }} /></Sheet>}
      {(sheet === 'keep' || sheet === 'login') && <Sheet title={sheet === 'keep' ? 'Sign up' : 'Log in'} onClose={() => { setProblem(''); keep(BILL, null); setSheet(null) }}><Setup key={sheet} mode={sheet} me={me} google={google} problem={problem} onMode={m => { setProblem(''); setSheet(m === 'login' ? 'login' : 'keep') }} onDone={got => { if (sheet === 'login') { keep(HERE, null); keep(SECRET, null); return location.replace(`${location.pathname}${got?.brought ? '?brought' : ''}`) } setSheet(null); post(at, 'You are signed up. Log in with your email on any device.'); void load(at).then(m => { if (m) resumeBill(m) }) }} /></Sheet>}
      {sheet === 'password' && me.user.email && <Sheet title="Change password" onClose={() => setSheet(null)}><ChangePassword email={me.user.email} google={google} onDone={() => { setSheet(null); post(at, 'Your password is changed. Every other browser and connected app is logged out.') }} /></Sheet>}
      {sheet === 'connect' && <Sheet title="Use Twiggy elsewhere" onClose={() => setSheet(null)}><Connect member={!!me.user.email} onSignUp={() => setSheet('keep')} /></Sheet>}
      {sheet === 'bill' && <Sheet title="Your bill" onClose={() => { billing.current = false; setSheet(null) }}><Checkout me={me} cart={cart} onSet={quietSet} onClose={() => { billing.current = false; setSheet(null) }} onAddress={() => setSheet('place')} onJoin={() => { keep(BILL, PATH.menu); join() }} onAsked={() => void load(at).then(m => setSheet(m?.approval ? 'approve' : null))} onPlaced={o => { billing.current = false; void load(at); follow(o, true) }} /></Sheet>}
      {sheet === 'place' && <Sheet title="Where should it go?" onClose={() => { const back = billing.current && me.user.pinned; billing.current = back; setSheet(back ? 'bill' : null) }}><Places me={me} why={me.user.pinned ? undefined : 'Every order needs an address and its location, so the time you see is right.'} onChange={() => void load(at)} onDone={address => { setSheet(null); void load(at).then(() => { if (cart.items.length && view !== 'chat' && (billing.current || !me.user.pinned)) openBill(true); else if (cart.items.length && view === 'chat' && (waiting || !me.user.pinned)) void run({ action: 'bill' }, `Deliver to ${address}`, at); else post(at, `Delivering to ${address}`) }) }} /></Sheet>}
      {sheet === 'invite' && <Sheet title="Invite friends" onClose={() => setSheet(null)}>{me.user.email ? <Invite /> : <div className="setup"><p>Sign up first, so your coupons are kept for you.</p><button className="btn primary" onClick={() => setSheet('keep')}>Sign up</button></div>}</Sheet>}
      {sheet === 'approve' && me.approval && <Sheet title={me.approval.action === 'place' ? 'Place this order?' : 'Cancel this order?'} onClose={() => setSheet(null)}><ApproveOrder key={me.approval.id} ask={me.approval} onDone={(said, order) => { if (!order?.incognito) post(at, said); if (order && me.approval?.action === 'place') follow(order, true); else setSheet(null); void load(at) }} onOver={why => { const id = me.approval?.id; void load(at).then(m => { if (m && m.approval?.id !== id) { setSheet(null); post(at, why) } }) }} /></Sheet>}
      {sheet === 'follow' && followed && <Sheet title={followed.order.status === 'CANCELLED' ? 'Your order is cancelled' : followed.fresh ? 'Your order is placed' : 'Your order'} onClose={() => setSheet(null)}><Follow key={followed.order.order_id} order={followed.order} onOrder={order => setFollowed(f => f && { ...f, order })} onCancelled={() => void load(at)} /></Sheet>}
      {sheet === 'change' && me.change && <Sheet title="Compare and apply" onClose={() => setSheet(null)}><Approve key={me.change.id} change={me.change} places={me.user.places} onDone={ok => { setSheet(null); post(at, ok ? 'Your profile is changed.' : 'Nothing was changed.'); void load(at) }} /></Sheet>}
    </div>
  )
}
