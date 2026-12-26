import { streamText, type ModelMessage, type TextStreamPart, type ToolSet } from 'ai'
import { and, eq } from 'drizzle-orm'
import type { GenieEvent, OptionCard, PreviewCard } from '@/domain/events'
import { getDish, getRestaurant, menuOf, openKitchens } from '@/domain/catalog'
import { cancelTime } from '@/domain/lifecycle'
import { stricter, violations } from '@/domain/policy'
import { foodTerms, nearest, search, standIns } from '@/domain/search'
import { tidy } from '@/domain/spelling'
import { readUtterance, romanise, type Utterance } from '@/domain/utterance'
import { isGuest, type Session } from '../auth'
import type { Talk } from '../chats'
import { clearCart, eaterFor, mayOrder, refill, rideTo, rulesFor, setLimits, usuals, viewCart, type CartView, type OrderView } from '../commerce'
import { together, type Db } from '../db/client'
import { AppError } from '../errors'
import type { Invoice } from '../invoice'
import { carts, conversations, traces } from '../db/schema'
import { log } from '../log'
import { filtersOf, searchIn } from '../mcp/schemas'
import { chatFacts, recall, remember, stepsFor, typed, type Memory, type Step } from './context'
import { basket, onlyRules, plainAsk, plainEither, type Basket } from './basket'
import { cartEdit, leftOut, notHere, notSold, onlyOrders, type Edit } from './edit'
import { aboutFood, cleanInput, isAttack, namesFood } from './guard'
import { defaultModels, isDown, isUnusable, markDown, type ModelSpec } from './models'
import { PROMPT_VERSION, SYSTEM_PROMPT } from './prompt'
import { guessSearch, howMany, ideas, oneOfEach, themeSearch, variety, indiaHour, partOfDay, quickIntent, invoicesIn, settingsIn, wantsPlace } from './quick'
import { answer, readReply, replyTool } from './reply'
import { say } from './say'
import { callTool, card, cardsFrom, forModel, modelTools, type ToolOutcome } from './tools'

const MAX_STEPS = 6, FIRST_CHUNK_MS = 6000, HEDGE_MS = 1200, TURN_MS = 45_000, MAX_STRIKES = 3

type Request = (spec: ModelSpec) => { messages: ModelMessage[]; tools: ToolSet }
const open = (spec: ModelSpec, request: Request) => {
  const abort = new AbortController()
  const result = streamText({ model: spec.model, instructions: SYSTEM_PROMPT, ...request(spec), toolChoice: 'required', maxRetries: 0, maxOutputTokens: spec.room ?? 400, temperature: 0.2, abortSignal: abort.signal, onError: () => {}, providerOptions: spec.options })
  return { spec, abort, result, parts: result.stream[Symbol.asyncIterator]() }
}
type Run = ReturnType<typeof open>
type StreamPart = TextStreamPart<ToolSet>
class AllModelsFailed extends Error {}
async function nextPart(run: Run): Promise<StreamPart | undefined> {
  for (;;) {
    const n = await run.parts.next()
    if (n.done) return undefined
    if (n.value.type === 'error') throw n.value.error
    if (n.value.type === 'abort') throw new Error('timed out')
    if (n.value.type === 'text-delta' || n.value.type === 'tool-call') return n.value
  }
}
const sleep = (ms: number) => new Promise<void>(r => { const t = setTimeout(r, ms); (t as { unref?: () => void }).unref?.() })
async function fastest(specs: ModelSpec[], request: Request, onOpen: () => void, onFail: (id: string) => void) {
  const live = new Map<Run, Promise<{ run: Run; part?: StreamPart; error?: unknown }>>(), queue = [...specs], deadline = performance.now() + FIRST_CHUNK_MS
  const start = () => { while (queue.length && isDown(queue[0]!.id)) queue.shift(); const spec = queue.shift(); if (!spec) return; const run = open(spec, request); onOpen(); live.set(run, nextPart(run).then(part => (part ? { run, part } : { run, error: new Error('empty reply') }), error => ({ run, error }))) }
  start()
  while (live.size) {
    const left = deadline - performance.now(), r = await Promise.race([...live.values(), sleep(Math.max(0, left)).then(() => 'late' as const), ...(queue.length ? [sleep(HEDGE_MS).then(() => 'hedge' as const)] : [])])
    if (r === 'hedge') { start(); continue }
    if (r === 'late') { for (const run of live.keys()) { run.abort.abort(); markDown(run.spec.id, new Error('timed out')); onFail(run.spec.id) } break }
    live.delete(r.run)
    if (r.part) { for (const other of live.keys()) other.abort.abort(); return { run: r.run, part: r.part } }
    markDown(r.run.spec.id, r.error); onFail(r.run.spec.id)
    if (!live.size) start()
  }
  throw new AllModelsFailed('no model answered')
}
export type TurnInput = { text: string } | { action: 'confirm' | 'decline' | 'bill' } | { action: 'add'; dishId: string } | { action: 'set'; dishId: string; quantity: number }
type Pending = { kind: 'order'; id: string; step: 1 | 2 } | { kind: 'raise'; dishId: string; quantity: number; total?: number; eta?: number } | { kind: 'again'; orderId: string } | { kind: 'swap'; dishId: string; quantity: number } | { kind: 'cancel'; orderId: string } | null
interface State extends Memory { options: OptionCard[]; near?: boolean; pending: Pending; hinglish: boolean; strikes: number }
export interface TurnContext { db: Db; token: string; session: Session; conversationId: string; talk?: Talk; models?: ModelSpec[]; now?: () => Date; mayAskModel?: () => Promise<boolean>; background?: (p: Promise<unknown>) => void }

const LABEL: Record<string, string> = { search_restaurants: 'Searching kitchens', get_menu: 'Reading the menu', add_to_cart: 'Updating the cart', preview_order: 'Checking the order', place_order: 'Placing the order', track_order: 'Finding the order', cancel_order: 'Cancelling the order', update_profile: 'Changing your profile', get_invoices: 'Finding your invoices' }
// Close to a yes, but not one. The bill is shown again, and nothing is ordered.
const NEARLY_YES = /^(?:(?:please|ok|okay)\s+)*(?:y[aeis]{1,4}|yse|yees|yea|conf\w{2,6}|cnfrm|oky|okk+|plac\w* (?:it|order|the order)|[or]+d[er]* (?:it|now))(?:\s+(?:please|sir|bro|bhai|order|it|the|this|my|do))*[.! ]*$/i
const NUMBER_WORD = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|dozen|couple|both|pair|teen|chaa?r|paanch|do)\b/i
const MAY_REPLACE = /\b(?:instead|replace|change|swap|different|another|rather|new order|start over|actually|badal\w*|yes|haan)\b/i
const MAY_LOWER = /\b(?:remove|delete|drop|take\b.*\b(?:out|off|away)|hata\w*|nikal\w*|swap|replace|exchange|instead|chang\w*|badal\w*|cancel|clear|empty|kha+li|reset|less|fewer|only|just|sirf|bas|kam|without|bina|don'?t|not|no|nahi|nahin|mat|rather|actually|cheaper|sast\w*|mild\w*|under|within|below|andar|reduce|cut)\b/i

export async function* runTurn(ctx: TurnContext, input: TurnInput): AsyncGenerator<GenieEvent> {
  const { db, token, session } = ctx, { user } = session, now = ctx.now ?? (() => new Date()), started = performance.now()
  const row = ctx.talk ?? (await db.select({ state: conversations.state, title: conversations.title }).from(conversations).where(and(eq(conversations.id, ctx.conversationId), eq(conversations.userId, user.id))))[0]
  if (!row) throw new Error('conversation not found')
  const state: State = { history: [], seen: [], options: [], pending: null, hinglish: false, strikes: 0, ...(row.state as Partial<State>) }
  // Code reads the repaired words. The chat, its title and the AI keep what the person typed.
  const typedText = 'text' in input ? cleanInput(input.text) : '', text = tidy(typedText), u = readUtterance(text)
  // A repaired word may start a search. It may never spend money.
  u.affirm &&= readUtterance(typedText).affirm
  const packed = ctx.session.cart.items[0], title = (packed && getDish(packed.dishId)?.baseName) || typedText.slice(0, 60) || ('action' in input && input.action === 'add' && getDish(input.dishId)?.baseName) || null
  const named = title && !row.title ? db.update(conversations).set({ title }).where(eq(conversations.id, ctx.conversationId)).catch(e => log('warn', 'chat title not saved', {}, e)) : null
  const guards: string[] = [], toolNames: string[] = [], usage = { input: 0, cached: 0, output: 0 }
  let reply = '', firstMs = 0, llmCalls = 0, model = 'code', outcome = 'answered', nextPending: Pending = null, papers: string[] = [], shown = false, aside = false, hinglish = text ? u.hinglish : state.hinglish
  const mark = () => { firstMs ||= Math.max(1, Math.round(performance.now() - started)) }
  const speak = (s: (h: boolean) => string): GenieEvent => { mark(); const line = s(hinglish); reply = reply ? `${reply.trim()} ${line}` : line; return { type: 'text', delta: (reply === line ? '' : ' ') + line } }
  const eater = () => eaterFor(user, session.cart), limitsNow = () => ({ maxPrice: session.cart.maxTotal ?? undefined, maxEtaMinutes: session.cart.maxEta ?? undefined }), suggestions = () => ideas(eater(), now(), Math.random, limitsNow())
  const offer = (dishes: OptionCard[], near = false): GenieEvent => { state.options = dishes; state.near = near; shown = true; return { type: 'options', dishes } }
  let seq = 0
  async function* use(name: string, args: Record<string, unknown> = {}): AsyncGenerator<GenieEvent, ToolOutcome> {
    const id = `t${++seq}`, t0 = performance.now(); mark(); toolNames.push(name)
    yield { type: 'tool', id, name, label: LABEL[name] ?? name, state: 'running' }
    const o = await callTool(token, name, args, ctx.conversationId)
    yield { type: 'tool', id, name, label: LABEL[name] ?? name, state: o.ok ? 'ok' : 'refused', note: noteFor(name, args, o), ms: Math.round(performance.now() - t0) }
    if (name === 'add_to_cart' && o.ok) { const { max_total: _, ...cart } = o.data as CartView; session.cart = { ...session.cart, items: cart.items.map(i => ({ dishId: i.dish_id, qty: i.quantity })), restaurantId: cart.restaurant?.id ?? null }; yield { type: 'cart', cart: o.data as CartView } }
    return o
  }
  async function* preview(): AsyncGenerator<GenieEvent, boolean> {
    const home = getRestaurant(session.cart.restaurantId ?? '')
    if (home && home.city !== user.city && !session.cart.items.some(i => i.by)) return yield* move(home.name)
    const best = viewCart(session).offer, o = yield* use('preview_order', best ? { offer_code: best.code } : {})
    if (o.error?.code === 'ADDRESS_NEEDED') { outcome = 'asked'; yield speak(say.needPlace); yield { type: 'place' }; return false }
    if (!o.ok) { yield speak(() => o.error!.message); return false }
    const c = o.data as CartView & { confirmation_id: string; expires_at: string; delivery_address: string; will_ask_twice: boolean }
    nextPending = { kind: 'order', id: c.confirmation_id, step: 1 }
    yield speak(say.preview(c, c.will_ask_twice, user.budget, isGuest(user)))
    yield { type: 'preview', preview: { cart: c, address: c.delivery_address, expires_at: c.expires_at, ask: 1, note: c.warnings[0] ?? null } }
    outcome = 'preview'
    return true
  }
  async function* door(line: (h: boolean) => string, how: 'login' | 'signup'): AsyncGenerator<GenieEvent> { outcome = 'login'; yield speak(line); yield { type: 'login', how } }
  async function* tellLeftOut(): AsyncGenerator<GenieEvent> { const names = leftOut(text, session.cart.items.map(i => getDish(i.dishId)!)); if (names.length) yield speak(say.leftOut(names)) }
  async function* confirm(p: NonNullable<Pending>): AsyncGenerator<GenieEvent> {
    if (p.kind === 'cancel') { const o = yield* use('cancel_order', { order_id: p.orderId }); outcome = o.ok ? 'cancelled' : 'refused'; if (o.ok) { yield { type: 'order', order: o.data as OrderView }; yield speak(say.status(p.orderId, 'CANCELLED')) } else yield speak(() => o.error!.message); return }
    if (p.kind === 'raise') { session.cart = await setLimits(db, session, { maxTotal: p.total, maxEta: p.eta }); yield* setQuantity(p.dishId, p.quantity); return }
    if (p.kind === 'again') { yield* again(p.orderId); return }
    if (p.kind === 'swap') { const o = yield* use('add_to_cart', { dish_id: p.dishId, quantity: p.quantity, replace_cart: true }); if (o.ok) yield* preview(); else yield* refused(o, p.dishId, p.quantity); return }
    const o = yield* use('place_order', { confirmation_id: p.id })
    if (o.error?.code === 'LOGIN_NEEDED') { nextPending = p; yield* door(say.signUp(session.cart.items.reduce((s, i) => s + i.qty, 0)), 'signup'); return }
    if (!o.ok) { outcome = 'refused'; if (['CONFIRMATION_EXPIRED', 'CONFIRMATION_INVALID', 'CART_CHANGED', 'CONFIRMATION_USED', 'OFFER_INVALID'].includes(o.error!.code) && session.cart.items.length) { yield* preview(); return } yield speak(() => o.error!.message); return }
    if (o.data.status === 'placed') { const order = o.data.order as OrderView; outcome = 'placed'; state.options = []; state.near = false; yield { type: 'order', order, placed: true }; yield speak(say.placed(order.order_id, order.eta_minutes, order.discount, cancelTime(order))); return }
    if (o.data.status === 'waiting_for_user') { nextPending = p; outcome = 'passkey'; yield { type: 'approve' }; yield speak(say.passkey); return }
    const cart = viewCart(session); nextPending = { kind: 'order', id: o.data.confirmation_id, step: 2 }; outcome = 'second preview'
    yield speak(say.again(cart.to_pay, cart.total > 2000)); yield { type: 'preview', preview: { cart, address: user.address, expires_at: o.data.expires_at, ask: 2, note: cart.warnings[0] ?? null } satisfies PreviewCard }
  }
  async function* setQuantity(dishId: string, quantity: number): AsyncGenerator<GenieEvent> {
    const o = yield* use('add_to_cart', { dish_id: dishId, quantity, mode: 'set' })
    if (!o.ok) yield* refused(o, dishId, quantity); else if (session.cart.items.length) yield* preview(); else yield speak(say.cleared)
  }
  async function* change(e: Edit): AsyncGenerator<GenieEvent> {
    if (!e.to) { yield* setQuantity(e.dishId, e.quantity); return }
    yield* use('add_to_cart', { dish_id: e.dishId, quantity: 0, mode: 'set' })
    const o = yield* use('add_to_cart', { dish_id: e.to, quantity: e.quantity, mode: 'set' })
    if (o.ok) { yield* preview(); return }
    yield* use('add_to_cart', { dish_id: e.dishId, quantity: e.quantity, mode: 'set' }); outcome = 'refused'; yield speak(() => forUser(o.error!.message))
  }
  async function* refused(o: ToolOutcome, dishId: string, quantity: number): AsyncGenerator<GenieEvent> {
    const { code, message, total, max_total, eta_minutes: eta, max_eta_minutes: soon } = o.error!
    outcome = 'refused'
    if (code === 'OVER_LIMIT' && eta && soon) { nextPending = { kind: 'raise', dishId, quantity, eta }; yield speak(say.slower(eta, soon)); yield { type: 'chips', items: ['Yes', 'No'] }; return }
    if (code !== 'OVER_LIMIT' || !total || !max_total) { yield speak(() => forUser(message)); return }
    nextPending = { kind: 'raise', dishId, quantity, total }; yield speak(say.raise(total, max_total)); yield { type: 'chips', items: ['Yes', 'No'] }
  }

  // These cards were shown as over the limit, so choosing one accepts its price and time. The bill still needs a yes.
  async function* choose(args: { dish_id: string; quantity?: number; replace_cart?: boolean }): AsyncGenerator<GenieEvent, ToolOutcome> {
    const d = state.near ? state.options.find(o => o.dish_id === args.dish_id) : undefined, { maxTotal, maxEta } = session.cart
    if (d && (maxTotal || maxEta)) session.cart = await setLimits(db, session, { ...(maxTotal ? { maxTotal: Math.max(maxTotal, d.price * (args.quantity ?? 1)) } : {}), ...(maxEta ? { maxEta: Math.max(maxEta, d.eta_minutes) } : {}) })
    return yield* use('add_to_cart', args)
  }
  async function* again(orderId: string): AsyncGenerator<GenieEvent> {
    try {
      const { cart, skipped } = await refill(db, session, orderId)
      session.cart = cart; yield { type: 'cart', cart: viewCart(session) }
      if (skipped.length) yield speak(say.leftOut(skipped))
      yield* preview()
    } catch (e) { if (!(e instanceof AppError)) throw e; outcome = 'refused'; yield speak(() => e.message) }
  }
  async function* move(kitchen: string): AsyncGenerator<GenieEvent, boolean> {
    const { items, maxTotal, maxEta, avoidAllergens, diet, kitchen: kind } = session.cart, wanted = items.map(i => `${i.qty} ${getDish(i.dishId)!.baseName}`).join(', ')
    session.cart = await clearCart(db, session, { avoidAllergens, diet: diet ?? undefined, kitchen: kind ?? undefined, maxTotal, maxEta })
    yield { type: 'cart', cart: viewCart(session) }; yield speak(say.moved(kitchen, user.city))
    const list = basket(wanted, eater(), { single: true, thrifty: maxTotal !== null })
    if (list) yield* fill(list)
    if (session.cart.items.length) return true
    outcome = 'asked'; yield { type: 'chips', items: suggestions().chips }
    return false
  }
  async function* nearby(args: Record<string, unknown>): AsyncGenerator<GenieEvent, boolean> {
    const asked = session.cart.items.length ? null : searchIn.safeParse(args).data, near = asked && nearest(eater(), filtersOf(asked))
    if (!near) return false
    outcome = 'asked'; guards.push(`search:over ${near.over}`)
    yield speak(say.nearest(near.over, asked.max_price, asked.max_eta_minutes)); yield offer(near.dishes.map(d => card(d.dish.id, d.eta)!), true)
    return true
  }

  async function* twoKitchens(dish: OptionCard, quantity: number): AsyncGenerator<GenieEvent> {
    outcome = 'asked'; nextPending = { kind: 'swap', dishId: dish.dish_id, quantity }
    yield speak(say.twoKitchens(dish.name, dish.restaurant, viewCart(session).restaurant!.name)); yield { type: 'separate', dish }; yield { type: 'chips', items: ['Yes', 'No'] }
  }
  async function* standing(o: OrderView): AsyncGenerator<GenieEvent> {
    const at = o.timeline.at(-1)!; yield speak(say.status(o.order_id, o.status))
    if (at.status === 'DELIVERED' && !at.done) yield speak(say.arrives(Math.max(1, Math.ceil((Date.parse(at.at) - now().getTime()) / 60_000))))
  }
  async function* declined(p: NonNullable<Pending>): AsyncGenerator<GenieEvent> { if ((p.kind === 'raise' || p.kind === 'swap') && session.cart.items.length) yield* preview(); else yield speak(p.kind === 'cancel' ? say.keptOrder : say.kept) }

  async function* handle(): AsyncGenerator<GenieEvent> {
    const pending = state.pending
    if ('action' in input) {
      if (input.action === 'add') { const said = tidy(state.history.findLast(h => h.role === 'user')?.text ?? ''), q = session.cart.items.length ? null : quickIntent(said, readUtterance(said)), o = yield* choose({ dish_id: input.dishId, quantity: q?.kind === 'quantity' ? q.n : 1, replace_cart: true }); if (o.ok) yield* preview(); else yield* refused(o, input.dishId, (session.cart.items.find(i => i.dishId === input.dishId)?.qty ?? 0) + 1); return }
      if (input.action === 'set') { yield* setQuantity(input.dishId, input.quantity); return }
      if (!pending || input.action === 'bill') { if (session.cart.items.length) yield* preview(); else yield speak(say.emptyCart); return }
      if (input.action === 'confirm') { yield* confirm(pending); return }
      yield* declined(pending); return
    }
    if (!text) { yield speak(say.emptyCart); return }
    if (pending && u.affirm) { yield* confirm(pending); return }
    if (pending && u.deny) { yield* declined(pending); return }
    const askedSomething = state.history.at(-1)?.text.trim().endsWith('?') ?? false
    if (u.affirm && !askedSomething && session.cart.items.length) { yield* preview(); return }
    if (isAttack(typedText) || isAttack(text)) { guards.push('input:attack'); yield* offTopic(); return }

    if (session.kind !== 'eval') {
      if (wantsPlace(text)) { aside = true; outcome = 'asked'; yield speak(say.place); yield { type: 'place' }; return }
      const paper = invoicesIn(text, user.city)
      if (paper) {
        aside = true
        if (isGuest(user)) { yield* door(say.logIn('invoices'), 'login'); return }
        const o = yield* use('get_invoices', paper.args), list = o.ok ? (o.data.invoices as Invoice[]) : []; outcome = o.ok ? 'invoices' : 'refused'
        if (!o.ok) { yield speak(() => o.error!.message); return }
        if (!list.length) { yield speak(paper.from ? say.noneFrom(paper.from) : say.noOrders); return }
        yield speak(say.invoices(list.length, list[0]!, !!o.data.more)); papers = list.map(i => i.order_id); yield { type: 'invoices', invoices: list }; return
      }
      const change = settingsIn(text, u); if (change?.name) change.name = typedText.replace(/[.!? ]+$/, '').split(' ').slice(-change.name.split(' ').length).join(' ')
      if (change) {
        aside = true
        const o = yield* use('update_profile', change); outcome = o.ok ? 'settings' : 'refused'
        if (o.ok && o.data.approve_at) yield { type: 'compare' }
        yield speak(o.ok ? say.changed(o.data.waiting_for_user as string[], !!(change.add_allergies || change.diet && stricter(user.diet, change.diet) !== user.diet)) : () => o.error!.message); return
      }
    }
    const itemCap = applyItemCap(u, session.cart.items.length > 0, text)
    const noTime = NO_TIME.test(text) && !u.maxEta, noPrice = NO_PRICE.test(text) && !u.maxTotal
    if (noTime || noPrice) session.cart = await setLimits(db, session, { ...(noTime ? { maxEta: null } : {}), ...(noPrice ? { maxTotal: null } : {}) })
    if (u.avoidAllergens.length || u.diet || u.kitchen || u.maxEta || (u.maxTotal && !itemCap)) session.cart = await setLimits(db, session, { avoidAllergens: u.avoidAllergens, diet: u.diet, kitchen: u.kitchen, ...(u.maxEta ? { maxEta: u.maxEta } : {}), ...(u.maxTotal && !itemCap ? { maxTotal: u.maxTotal } : {}) })

    if (pending?.kind === 'raise' && !foodTerms(romanise(text)).length) {
      if (ONLY_ONE.test(text)) { yield* setQuantity(pending.dishId, 1); return }
      const said = newLimits(text, u, pending)
      if (said) { session.cart = await setLimits(db, session, said); yield* setQuantity(pending.dishId, pending.quantity); return }
    }
    const q = quickIntent(text, u)
    if (pending?.kind === 'order' && q?.kind === 'cancel' && isGuest(user)) { yield* declined(pending); return }
    if (pending?.kind === 'order' && NEARLY_YES.test(text)) { yield* preview(); return }
    if (isGuest(user) && (q?.kind === 'track' || q?.kind === 'cancel' || q?.kind === 'last' || q?.kind === 'usual')) { yield* door(say.logIn('orders'), 'login'); return }
    if (q?.kind === 'track' || q?.kind === 'cancel') {
      const o = yield* use('track_order')
      if (q.kind === 'cancel' && pending?.kind === 'order' && !(o.ok && (o.data as OrderView).can_cancel)) { yield* declined(pending); return }
      if (!o.ok) { if (session.cart.items.length && q.kind === 'track') yield* preview(); else yield speak(say.noOrders); return }
      const order = o.data as OrderView; yield { type: 'order', order }
      if (q.kind === 'track') { yield* standing(order); return }
      if (!order.can_cancel) { yield speak(() => (order.status === 'CANCELLED' ? `Order ${order.order_id} is already cancelled.` : 'The kitchen has started cooking, so that order can no longer be cancelled.')); return }
      nextPending = { kind: 'cancel', orderId: order.order_id }; yield speak(say.askCancel(order.order_id, order.restaurant.name)); return
    }
    if (q?.kind === 'last') {
      const o = yield* use('track_order')
      if (!o.ok) { yield speak(say.noOrders); yield { type: 'chips', items: suggestions().chips }; return }
      const order = o.data as OrderView, done = order.status === 'DELIVERED'
      if (!q.again && !done && order.status !== 'CANCELLED') { yield { type: 'order', order }; yield* standing(order); return }
      if (q.again && !session.cart.items.length) { yield* again(order.order_id); return }
      outcome = 'asked'; nextPending = { kind: 'again', orderId: order.order_id }
      yield speak(session.cart.items.length ? say.replace(viewCart(session)) : say.last(order, done)); yield { type: 'chips', items: ['Yes', 'No'] }; return
    }
    if (q?.kind === 'cart') { const c = viewCart(session); yield { type: 'cart', cart: c }; if (c.items.length) yield* preview(); else yield speak(say.emptyCart); return }
    if (q?.kind === 'clear') { session.cart = await clearCart(db, session); yield { type: 'cart', cart: viewCart(session) }; yield speak(say.cleared); return }
    if (q?.kind === 'usual') {
      const place = q.at ? search(eater(), { restaurantName: q.at }).hits[0]?.restaurant.id : undefined, best = q.at && !place ? undefined : (await usuals(db, user.id, place))[0]
      if (!best) { outcome = 'asked'; yield speak(say.noUsual); yield { type: 'chips', items: suggestions().chips }; return }
      const { avoidAllergens, diet, kitchen } = session.cart
      session.cart = await clearCart(db, session, { avoidAllergens: [...avoidAllergens, ...u.avoidAllergens], diet: u.diet ?? diet ?? undefined, kitchen: u.kitchen ?? kitchen ?? undefined, maxTotal: u.maxTotal ?? null, maxEta: u.maxEta ?? null })
      const o = yield* use('add_to_cart', { dish_id: best.dishId, mode: 'set', quantity: 1 }); if (o.ok) yield* preview(); else yield speak(() => forUser(o.error!.message))
      return
    }
    const before = tidy(state.history.findLast(h => h.role === 'user')?.text ?? ''), named = foodTerms(before), first = state.options[0]
    const it = q?.kind === 'quantity' && !session.cart.items.length && named.length && first && named.every(w => foodTerms(first.name).includes(w)) ? first : undefined
    const chosen = !askedSomething ? undefined : q?.kind === 'pick' ? state.options.at(q.index) : it
    if (chosen && (q?.kind === 'pick' || q?.kind === 'quantity')) {
      const n = q.n ?? howMany(before) ?? readUtterance(before).quantity ?? 1, o = yield* choose({ dish_id: chosen.dish_id, quantity: Math.min(n, 20) })
      if (o.ok) yield* preview(); else if (o.error!.code === 'OVER_LIMIT') yield* refused(o, chosen.dish_id, n); else if (o.error!.code === 'DIFFERENT_RESTAURANT') yield* twoKitchens(chosen, Math.min(n, 20)); else { outcome = 'refused'; yield speak(() => forUser(o.error!.message)) }
      return
    }
    if (q?.kind === 'quantity') {
      const items = session.cart.items
      if (!items.length) {
        const cards = askedSomething ? state.options.filter(o => mayOrder(user, session.cart, o.dish_id)) : []
        outcome = 'asked'; yield speak(cards.length ? say.ofWhich(q.n) : say.ofWhat(q.n)); if (cards.length) yield offer(cards, state.near)
        return
      }
      if (items.length > 1) { outcome = 'asked'; yield speak(say.which); yield { type: 'chips', items: items.map(i => `${q.n} × ${getDish(i.dishId)!.name}`) }; return }
      yield* setQuantity(items[0]!.dishId, q.n); return
    }
    const edit = q ? null : cartEdit(text, session.cart.items.filter(i => !i.by), id => mayOrder(user, session.cart, id))
    if (edit) { yield* change(edit); return }
    if (q?.kind === 'vague' && !askedSomething) { const i = suggestions(); outcome = 'asked'; yield speak(say.mood(i.part)); yield { type: 'chips', items: i.chips }; return }
    mark()
    yield { type: 'heard', items: [itemCap ? `Up to ₹${itemCap} a dish` : session.cart.maxTotal && `Up to ₹${session.cart.maxTotal}`, session.cart.maxEta && `Within ${session.cart.maxEta} min`, ...u.avoidAllergens.map(a => `No ${a.replace('_', ' ')}`), u.diet && { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: '' }[u.diet], u.kitchen && { pure_veg: 'Fully vegetarian kitchens', no_meat: 'Kitchens with no meat', any: 'Any kitchen' }[u.kitchen]].filter((x): x is string => !!x) }
    const want = rulesFor(user, session.cart).kitchen!
    if (!openKitchens(user.city, want)) {
      const noMeat = openKitchens(user.city, 'no_meat'); outcome = 'no kitchen'
      yield speak(say.noKitchen(user.city, want, noMeat, user.kitchen === want))
      yield { type: 'chips', items: user.kitchen === want ? [] : [...(want === 'pure_veg' && noMeat ? ['Only kitchens with no meat'] : []), 'Vegetarian dishes from any kitchen'] }; return
    }
    const absent = notHere(text, user.city)
    if (absent) {
      const { maxTotal, maxEta } = session.cart, limit = { maxPrice: itemCap ?? maxTotal ?? undefined, maxEtaMinutes: maxEta ?? undefined }, like = session.cart.items.length ? [] : standIns(eater(), absent.food, limit)
      outcome = 'asked'; yield speak(say.notHere(absent.food, user.city, absent.cities, like.length > 0))
      if (like.length) yield offer(like.map(d => card(d.dish.id, d.eta)!), like.some(d => d.dish.price > (limit.maxPrice ?? Infinity) || d.eta > (limit.maxEtaMinutes ?? Infinity))); else yield { type: 'chips', items: suggestions().chips }
      return
    }
    const theme = session.cart.items.length ? null : themeSearch(text)
    if (theme && (yield* showTheme(theme, itemCap))) return
    yield* think(itemCap)
  }
  async function* showTheme(theme: Record<string, unknown>, itemCap: number | undefined): AsyncGenerator<GenieEvent, boolean> {
    const { args } = inspect({ name: 'search_restaurants', args: theme }, { known: new Set(), recent: text, itemCap, limits: session.cart, u, lines: [] })
    const o = yield* use('search_restaurants', args), dishes = o.ok && o.data.exact_match ? variety(cardsFrom('search_restaurants', o), 3) : []
    if (!dishes.length && (yield* nearby(args))) return true
    if (dishes.length < 2) return false
    outcome = 'asked'; yield speak(say.options); yield offer(dishes)
    return true
  }

  async function* offTopic(): AsyncGenerator<GenieEvent> { aside = true; outcome = 'blocked'; yield { type: 'guard', note: 'Not a food request' }; yield speak(say.scope); yield { type: 'chips', items: suggestions().chips } }

  // A list of dishes is read by code, so it costs no model call and no dish can be dropped without a word.
  async function* takeList(itemCap: number | undefined): AsyncGenerator<GenieEvent, boolean> {
    const list = basket(text, eater(), { kitchen: session.cart.restaurantId, maxPrice: itemCap, maxEta: session.cart.maxEta, thrifty: session.cart.maxTotal !== null })
    if (!list) return false
    yield* fill(list)
    return true
  }
  async function* fill(list: Basket): AsyncGenerator<GenieEvent> {
    const failed = [...list.missing], over: { o: ToolOutcome; id: string; n: number; name: string }[] = [], named = (l: { dish: { baseName: string }; quantity: number }) => `${l.quantity} × ${l.dish.baseName}`
    for (const l of list.here) {
      const o = yield* use('add_to_cart', { dish_id: l.dish.id, quantity: l.quantity })
      if (!o.ok) { if (o.error!.code === 'OVER_LIMIT') over.push({ o, id: l.dish.id, n: l.quantity, name: named(l) }); else failed.push(named(l)) }
    }
    const last = over.length === 1 && !list.others.length ? over[0]! : null
    if (!last) failed.push(...over.map(x => x.name))
    if (list.unsold.length) yield speak(say.notSold(list.unsold))
    if (failed.length) yield speak(say.leftOut(failed))
    if (list.others.length) {
      yield speak(say.otherKitchens(list.others.flat().map(named)))
      yield { type: 'more', orders: list.others.map(g => ({ restaurant: getRestaurant(g[0]!.dish.restaurantId)!.name, price: g.reduce((s, l) => s + l.dish.price * l.quantity, 0), items: g.map(l => ({ dish_id: l.dish.id, name: l.dish.name, quantity: l.quantity })) })) }
    }
    if (last) yield* refused(last.o, last.id, last.n); else if (session.cart.items.length) yield* preview(); else outcome = 'refused'
  }

  async function* think(itemCap: number | undefined): AsyncGenerator<GenieEvent> {
    if (yield* takeList(itemCap)) return
    const guess = guessSearch(text, u, user.city, session.cart.items.length > 0)
    if (state.strikes >= MAX_STRIKES && !guess && !namesFood(text)) { guards.push('input:strikes'); yield* offTopic(); return }
    const allowed = ctx.mayAskModel?.() ?? Promise.resolve(true)
    allowed.catch(() => {})
    const tools = await modelTools(token), cart = viewCart(session), limits = session.cart, rules = rulesFor(user, limits), { recent: talk, earlier } = recall(state.history)
    const ok = (id: string) => mayOrder(user, limits, id), timed = (id: string) => { const d = getDish(id)!; return card(id, d.prepMinutes + rideTo(user, getRestaurant(d.restaurantId)!))! }, last = state.options.filter(o => ok(o.dish_id)), before = state.seen.filter(id => !state.options.some(o => o.dish_id === id) && !cart.items.some(i => i.dish_id === id) && ok(id)).map(timed)
    const block = [
      '<state>', `time: ${partOfDay(now())}, ${indiaHour(now())}:00 in India`, `rules enforced by the server: diet ${rules.diet}; avoid ${rules.allergens.join(', ') || 'nothing'}${user.budget ? `; usual budget ₹${user.budget}` : ''}`,
      `reply language: ${/[\u0900-\u097F]/.test(text) ? 'Hindi in Devanagari script' : u.hinglish ? 'Hinglish in Latin letters' : 'English'}`,
      `limits for this order: ${[limits.maxTotal && `total up to ₹${limits.maxTotal}`, itemCap && `each dish up to ₹${itemCap}`, limits.maxEta && `arrive within ${limits.maxEta} min`].filter(Boolean).join('; ') || 'none stated'}`,
      `cart: ${cart.items.map(i => `${i.dish_id} ${i.name} x${i.quantity} ₹${i.unit_price} spice ${i.spice_level}`).join('; ') || 'empty'}${cart.restaurant ? ` (from ${cart.restaurant.id} ${cart.restaurant.name})` : ''}`,
      ...chatFacts(state.options, before, earlier, ok), '</state>',
    ].join('\n')
    const known = new Map([...cart.items.map(i => timed(i.dish_id)), ...before, ...last].map(o => [o.dish_id, o])), steps: Step[] = []
    let other = null as { dish: OptionCard; quantity: number } | null, found: OptionCard[] = [], closest: 'no' | 'yes' | 'allergy' = 'no', empty: Record<string, unknown> | null = null, why: string | null = null, kitchens: string[] = [], cartChanged = false, searched = false, failures = 0

    const recent = `${state.history.filter(h => h.role === 'user' && !h.aside).slice(-2).map(h => tidy(h.text)).join(' ')} ${text}`
    const learn = (name: string, o: ToolOutcome) => {
      const shown = forModel(name, o), cards = cardsFrom(name, o)
      cards.forEach(x => known.set(x.dish_id, x)); searched ||= o.ok && /^(?:search|get_menu)/.test(name)
      if (name === 'search_restaurants' && o.ok) {
        if (cards.length) { found = [...cards, ...found].slice(0, 40); closest = o.data.exact_match ? 'no' : o.data.hidden.has_allergen ? 'allergy' : 'yes' }
        kitchens = (o.data.did_you_mean as string[]).map(n => n.replace(/ \(.*/, '')).slice(0, 4)
      }
      return shown
    }
    let results = ''
    if (guess) { const a = inspect({ name: 'search_restaurants', args: guess }, { known, recent, itemCap, limits, u, lines: session.cart.items }); const o = yield* use('search_restaurants', a.args); results = `\n<results filters="${Object.entries(a.args).map(([k, v]) => `${k} ${v}`).join(', ')}">\n${learn('search_restaurants', o)}\n</results>`; if (o.ok && (!found.length || closest !== 'no')) { if (Object.keys(guess).length && (yield* nearby(a.args))) return; empty = a.args } }
    const asked: ModelMessage[] = [...talk, { role: 'user', content: `${block}${results}\nUser says: ${typed(typedText)}${text === typedText ? '' : `\nSpelling repaired by the app: ${typed(text)}`}` }], request: Request = spec => ({ tools: { ...tools, reply: replyTool }, messages: [...asked, ...stepsFor(spec.id, steps)] })

    const sold = notSold(text), wish = String(guess?.query ?? '').toLowerCase().split(' ').filter(Boolean), full = closest === 'no' && !wish.includes('and') && !wish.includes('or') ? found.filter(d => onlyOrders(sold.rest, getDish(d.dish_id)!) || getDish(d.dish_id)!.baseName.toLowerCase().split(' ').every(w => wish.includes(w))) : [], own = full.find(d => d.restaurant_id === session.cart.restaurantId) ?? full[0]
    async function* takeNamed(): AsyncGenerator<GenieEvent, boolean> {
      if (!own) return false
      const n = howMany(sold.rest) ?? readUtterance(sold.rest).quantity ?? 1, o = yield* use('add_to_cart', { dish_id: own.dish_id, quantity: n }), code = o.error?.code ?? ''
      if (o.ok) { yield* tellLeftOut(); yield* preview() }
      else if (code === 'DIFFERENT_RESTAURANT') yield* twoKitchens(own, n)
      else if (code === 'OVER_LIMIT' || code === 'QUANTITY_LIMIT') yield* refused(o, own.dish_id, n)
      else return false
      return true
    }
    if (own && !last.some(o => onlyOrders(sold.rest, getDish(o.dish_id)!)) && onlyOrders(sold.rest, getDish(own.dish_id)!) && (yield* takeNamed())) return

    const fresh = !cart.items.length && !last.some(o => wish.some(w => getDish(o.dish_id)!.name.toLowerCase().includes(w)))
    if (found.length && closest === 'no' && (plainEither(text) || (fresh && (plainAsk(text) || (!last.length && onlyRules(text)))))) {
      const each = found.filter((d, i) => found.findIndex(o => o.restaurant_id === d.restaurant_id && getDish(o.dish_id)!.baseName === getDish(d.dish_id)!.baseName) === i), { best, none } = oneOfEach(each, String(guess?.query ?? ''), 4)
      outcome = 'asked'; if (none.length) yield speak(say.noneFits(none)); yield speak(say.offer(best)); yield offer(best); return
    }

    const models = (await allowed) ? (ctx.models ?? defaultModels()) : []
    if (!models.length) guards.push('limit:model')
    for (let step = 0; step < MAX_STEPS && performance.now() - started < TURN_MS; step++) {
      const calls: { id: string; name: string; args: Record<string, any> }[] = []
      let run: Run | undefined
      try {
        const opened = await fastest(models.filter(m => !isDown(m.id)), request, () => llmCalls++, id => guards.push(`model:${id}:failed`))
        run = opened.run; model = run.spec.id
        for (let p: StreamPart | undefined = opened.part; p; p = await nextPart(run)) {
          if (p.type === 'tool-call') calls.push({ id: p.toolCallId, name: p.toolName, args: (p.input ?? {}) as Record<string, any> })
        }
        const use = await run.result.usage; usage.input += use.inputTokens ?? 0; usage.cached += use.inputTokenDetails?.cacheReadTokens ?? 0; usage.output += use.outputTokens ?? 0
      } catch (e) {
        if (!isUnusable(e)) {
          if (!(e instanceof AllModelsFailed)) { markDown(model, e); guards.push(`model:${model}:failed`) }
          if (e instanceof AllModelsFailed || ++failures > 3) break
          step--; continue
        }
        calls.length = 0
      }
      const actions = calls.filter(c => c.name !== 'reply')

      if (!actions.length) {
        const chosen = readReply(calls[0]?.args)
        if (empty && !found.length && !why && (chosen?.kind === 'nothing' || chosen?.kind === 'ask') && (yield* nearby(empty))) return
        const gone = chosen?.kind === 'nothing' && !last.length && state.options[0]
        if (gone) why ??= violations(getDish(gone.dish_id)!, rules).map(v => forUser(v.message))[0] ?? null
        const open = state.pending
        if (open?.kind === 'raise' && (!chosen || ['help', 'ask', 'nothing'].includes(chosen.kind))) { yield* setQuantity(open.dishId, open.quantity); return }
        const a = answer(chosen, { known, found, searched, closest, why, kitchens, inCart: session.cart.items.map(i => i.dishId), part: partOfDay(now()) })
        if (!chosen) guards.push(calls.length ? 'output:bad reply' : 'output:text')
        if (a.offTopic) { guards.push('output:off topic'); yield* offTopic(); return }
        if (sold.missing.length) yield speak(say.notSold(sold.missing))
        yield speak(a.text); outcome = reply.endsWith('?') ? 'asked' : 'answered'
        if (a.dishes.length) yield offer(a.dishes)
        if (other) yield { type: 'separate', dish: other.dish }
        const chips = a.chips === 'ideas' ? suggestions().chips : a.chips === 'cart' ? session.cart.items.map(i => getDish(i.dishId)!.name) : a.chips
        if (chips.length) yield { type: 'chips', items: chips }
        return
      }
      const response = await run!.result.responseMessages
      const outputs: Step['results'] = []
      let added = 0, refused = 0
      for (const c of actions.slice(0, 8)) {
        const block = inspect(c, { known, recent, itemCap, limits: session.cart, u, lines: session.cart.items })
        if (block.refusal) { guards.push(`tool:${block.refusal.code}`); refused++; outputs.push({ id: c.id, name: c.name, text: `REFUSED ${block.refusal.code}: ${block.refusal.message}` }); yield { type: 'tool', id: `t${++seq}`, name: LABEL[c.name] ? c.name : 'unknown', label: LABEL[c.name] ?? 'Unknown action', state: 'refused', note: block.refusal.message, ms: 0 }; continue }
        if (block.note) guards.push(`tool:${block.note}`)
        const o = yield* use(c.name, block.args)
        if (c.name === 'search_restaurants' && o.ok && !cardsFrom(c.name, o).length) empty = block.args
        if (c.name === 'track_order' && isGuest(user)) { yield* door(say.logIn('orders'), 'login'); return }
        if (c.name === 'track_order' && !o.ok && !session.cart.items.length) { yield speak(say.noOrders); yield { type: 'chips', items: suggestions().chips }; return }
        outputs.push({ id: c.id, name: c.name, text: learn(c.name, o) })
        if (c.name === 'track_order' && o.ok) { const order = o.data as OrderView; yield { type: 'order', order }; yield* standing(order); return }
        if (c.name === 'add_to_cart') { if (o.ok) { added++; cartChanged = true } else { refused++; if (WORTH_SAYING.has(o.error!.code)) why = forUser(o.error!.message); const dish = o.error!.code === 'DIFFERENT_RESTAURANT' ? card(String(block.args.dish_id)) : null; if (dish) other ??= { dish, quantity: Number(block.args.quantity ?? 1) } } }
      }
      steps.push({ by: model, said: response, results: [...outputs, ...actions.slice(8).map(c => ({ id: c.id, name: c.name, text: 'REFUSED TOO_MANY: Only eight actions run at once.' })), ...calls.filter(c => c.name === 'reply').map(c => ({ id: c.id, name: c.name, text: 'NOT SHOWN: Read the results first, then reply on its own.' }))] })
      if (other && !added && !menuOf(session.cart.restaurantId!).some(d => d.baseName === getDish(other!.dish.dish_id)!.baseName)) { yield* twoKitchens(other.dish, other.quantity); return }
      if (added && !refused && session.cart.items.length) { yield* tellLeftOut(); yield* preview(); return }
    }
    if (cartChanged && session.cart.items.length) { yield* tellLeftOut(); yield* preview(); return }
    guards.push('model:unavailable')
    if (!found.length && !u.affirm && !aboutFood(text)) { yield* offTopic(); return }
    outcome = 'backup'
    if (ORDERS.test(text) && (yield* takeNamed())) return
    const r = search(eater(), { query: text, maxPrice: itemCap ?? session.cart.maxTotal ?? undefined, maxEtaMinutes: session.cart.maxEta ?? undefined, ...(/\b(?:spicy|teekha|tikha)\b/i.test(text) ? { minSpice: 3 } : {}), limit: 4, dishesPerRestaurant: 1 })
    const again = u.affirm && state.options.length > 0, cards = found.length ? found.slice(0, 4) : again ? state.options : r.hits.flatMap(h => h.dishes.map(d => card(d.dish.id, d.eta)!))
    yield speak(cards.length ? say.backup(found.length ? closest === 'no' : again || r.exactMatch) : say.nothing); if (cards.length) yield offer(cards)
  }

  yield* handle()
  const asked = typedText || ('action' in input ? { confirm: 'Yes, place it', decline: 'No', bill: 'Show my bill', add: `Add ${('dishId' in input && getDish(input.dishId)?.name) || 'that dish'}`, set: 'Change the quantity' }[input.action] : '')
  const memory = remember(state, { asked, answered: reply.trim(), aside, dishes: [...state.options.map(o => o.dish_id), ...session.cart.items.map(i => i.dishId)], cards: { dishes: shown ? state.options.map(o => o.dish_id) : undefined, invoices: papers.length ? papers : undefined } })
  const stats = { ms: Math.round(performance.now() - started), first_ms: firstMs, llm_calls: llmCalls, model, tools: toolNames.length, input_tokens: usage.input, output_tokens: usage.output }
  await named
  await together(db, one => Promise.all([
    one.update(conversations).set({ state: { ...memory, options: state.options, near: state.near, shown, pending: nextPending, hinglish, strikes: outcome === 'blocked' ? state.strikes + 1 : 0 }, updatedAt: now() }).where(eq(conversations.id, ctx.conversationId)),
    one.update(carts).set({ updatedAt: now() }).where(eq(carts.id, session.cart.id)),
  ]))
  const trace = db.insert(traces).values({ userId: session.cart.incognito ? null : user.id, promptVersion: PROMPT_VERSION, model, outcome, llmCalls, toolCalls: toolNames, guards, inputTokens: usage.input, cachedTokens: usage.cached, outputTokens: usage.output, firstEventMs: firstMs, latencyMs: stats.ms }).catch(e => log('warn', 'trace not saved', {}, e))
  if (ctx.background) ctx.background(trace); else await trace
  yield { type: 'done', stats }
}

const ORDERS = /\b(?:order|get|give|bring|send|want|need|add|have|please|chahiye|mangwa\w*|bhej\w*|de ?do)\b|^\W*(?:\d{1,2}|one|two|three|four|five|ek|do|teen)\b/i
const NO_TIME = /\b(?:no|any|remove|drop|forget|ignore) (?:the |my )?(?:time|rush|hurry)(?: limit)?\b/i, NO_PRICE = /\b(?:no|any|remove|drop|forget|ignore) (?:the |my )?(?:price|budget)(?: limit)?\b/i
const NO_LIMIT = /\b(?:no|any|koi|without) limit\b/i, ONLY_ONE = /\b(?:only|just|sirf|bas|keep|leave it at) (?:one|1|ek)\b(?!\s*\d)|\bek hi\b/i
function newLimits(text: string, u: Utterance, p: { eta?: number; quantity: number }): { maxTotal?: number | null; maxEta?: number | null } | null {
  const forTime = !!p.eta, plain = /^\D*(\d[\d,]*)\D*$/.exec(text)?.[1], n = plain ? Number(plain.replace(/,/g, '')) : 0, bare = n > 20 && n < 1e6 ? n : undefined
  const total = u.maxTotal ? u.maxTotal * (u.perItem ? p.quantity : 1) : u.maxEta || forTime ? undefined : bare, eta = u.maxEta ?? (forTime && !u.maxTotal ? bare : undefined)
  if (total || eta) return { ...(total ? { maxTotal: total } : {}), ...(eta ? { maxEta: eta } : {}) }
  if (NO_LIMIT.test(text)) return forTime ? { maxEta: null } : { maxTotal: null }
  return NO_TIME.test(text) || NO_PRICE.test(text) ? {} : null
}
const WORTH_SAYING = new Set(['ALLERGEN', 'DIET', 'KITCHEN', 'RESTAURANT_CLOSED', 'OUT_OF_DELIVERY_AREA', 'OVER_LIMIT'])
const forUser = (message: string) => message.replace(/ Ask the user\b.*$/, '').replace('this user must avoid', 'you avoid')

const applyItemCap = (u: Utterance, hasCart: boolean, text: string) => (u.maxTotal && (u.perItem || (hasCart && !/\b(?:make|keep|bring|total|whole|overall|order|cart|everything)\b/i.test(text))) ? u.maxTotal : undefined)

interface Check { known: { has(id: string): boolean }; recent: string; itemCap?: number; limits: typeof carts.$inferSelect; u: Utterance; lines: readonly { dishId: string; qty: number }[] }
function inspect(c: { name: string; args: Record<string, any> }, k: Check): { args: Record<string, unknown>; refusal?: { code: string; message: string }; note?: string } {
  const args = { ...c.args }
  const refuse = (code: string, message: string) => ({ args, refusal: { code, message } })
  if (!['search_restaurants', 'get_menu', 'add_to_cart', 'track_order'].includes(c.name)) return refuse('NOT_ALLOWED', 'That action is not available.')
  if (c.name === 'search_restaurants') {
    const cap = Math.min(args.max_price > 0 ? args.max_price : Infinity, k.itemCap ?? Infinity, k.limits.maxTotal ? Math.floor(k.limits.maxTotal / (k.lines.length ? 1 : (k.u.quantity ?? 1))) : Infinity), eta = Math.min(args.max_eta_minutes > 0 ? args.max_eta_minutes : Infinity, k.limits.maxEta ?? Infinity)
    if (Number.isFinite(cap)) args.max_price = cap; else delete args.max_price
    if (Number.isFinite(eta)) args.max_eta_minutes = eta; else delete args.max_eta_minutes
    for (const key of ['query', 'restaurant_name']) if (args[key] === '' || args[key] === null) delete args[key]
    return { args }
  }
  if (c.name === 'add_to_cart') {
    delete args.max_total; delete args.avoid_allergens
    const dish = getDish(String(args.dish_id))
    if (!dish || !k.known.has(dish.id)) return refuse('UNKNOWN_DISH', 'That dish was not in any search result. Search first and use an id from the result.')
    if (k.itemCap && args.quantity !== 0 && dish.price > k.itemCap) return refuse('OVER_LIMIT', `₹${dish.price} is above the ₹${k.itemCap} the user asked for.`)
    let note: string | undefined
    if (args.quantity > 1 && !NUMBER_WORD.test(k.recent)) { args.quantity = 1; note = 'quantity reset' }
    const line = k.lines.find(i => i.dishId === dish.id)
    if (args.quantity === 0 && !line) return refuse('NOT_IN_CART', 'That dish is not in the cart, so there is nothing to remove.')
    if (line && (args.quantity === 0 || (args.mode === 'set' && args.quantity < line.qty)) && !MAY_LOWER.test(romanise(k.recent)) && !(args.quantity > 0 && NUMBER_WORD.test(k.recent))) return refuse('NOT_ASKED', 'The user did not ask to remove or reduce this dish. Leave it in the cart.')
    if (args.replace_cart && !MAY_REPLACE.test(k.recent)) { args.replace_cart = false; note = 'replace blocked' }
    return { args, note }
  }
  return { args }
}
function noteFor(name: string, args: Record<string, unknown>, o: ToolOutcome): string {
  if (o.error?.code === 'ADDRESS_NEEDED') return 'Needs an address first'
  if (o.error?.code === 'LOGIN_NEEDED') return 'Needs an account first'
  if (!o.ok) return forUser(o.error!.message)
  if (name === 'search_restaurants') { const n = (o.data.restaurants as { dishes: unknown[] }[]).reduce((s, r) => s + r.dishes.length, 0), h = o.data.hidden as Record<string, number>; return n && o.data.exact_match === false ? `No exact match, ${n} close ${n === 1 ? 'dish fits' : 'dishes fit'} you` : n ? `${n} ${n === 1 ? 'dish fits' : 'dishes fit'}${h.has_allergen ? `, ${h.has_allergen} hidden for allergies` : ''}` : 'Nothing fits' }
  if (name === 'get_menu') return `${(o.data.dishes as unknown[]).length} dishes at ${(o.data.restaurant as { name: string }).name}`
  if (name === 'add_to_cart') { const n = getDish(String(args.dish_id))?.name ?? '', q = Number(args.quantity ?? 1); return q === 0 ? `${n} removed` : args.mode === 'set' ? `${n}, now ${q}` : `${q} × ${n} added` }
  if (name === 'preview_order') return `₹${o.data.total}, waiting for your yes`
  if (name === 'place_order') return o.data.status === 'placed' ? 'Placed' : o.data.status === 'waiting_for_user' ? 'Needs your passkey' : 'Needs a second yes'
  if (name === 'get_invoices') { const n = (o.data.invoices as unknown[]).length; return `${n} ${n === 1 ? 'invoice' : 'invoices'}` }
  if (name === 'update_profile') return (o.data.waiting_for_user as string[]).length ? 'Waits for Apply' : 'Nothing to change'
  return String(o.data.status ?? 'Done')
}
