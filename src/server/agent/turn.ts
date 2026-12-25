import { streamText, type ModelMessage, type TextStreamPart, type ToolSet } from 'ai'
import { and, eq } from 'drizzle-orm'
import type { GenieEvent, OptionCard, PreviewCard } from '@/domain/events'
import { getDish, menuOf, openKitchens } from '@/domain/catalog'
import { cancelTime } from '@/domain/lifecycle'
import { stricter } from '@/domain/policy'
import { search } from '@/domain/search'
import { readUtterance, type Utterance } from '@/domain/utterance'
import type { Session } from '../auth'
import type { Talk } from '../chats'
import { clearCart, eaterFor, mayOrder, rulesFor, setLimits, usuals, viewCart, type CartView, type OrderView } from '../commerce'
import { together, type Db } from '../db/client'
import { carts, conversations, traces } from '../db/schema'
import { log } from '../log'
import { chatFacts, recall, remember, stepsFor, typed, type Memory, type Step } from './context'
import { cleanInput, fits, isAttack, mentions, numbersIn, ReplyGate, type Offer } from './guard'
import { defaultModels, isDown, markDown, type ModelSpec } from './models'
import { PROMPT_VERSION, SYSTEM_PROMPT } from './prompt'
import { guessSearch, ideas, themeSearch, variety, indiaHour, partOfDay, quickIntent, settingsIn, wantsPlace } from './quick'
import { say } from './say'
import { callTool, card, cardsFrom, forModel, modelTools, type ToolOutcome } from './tools'

const MAX_STEPS = 6, FIRST_CHUNK_MS = 9000, HEDGE_MS = 1200, TURN_MS = 45_000

/** What to send, written for one model. */
type Request = (spec: ModelSpec) => { messages: ModelMessage[]; tools: ToolSet }
const open = (spec: ModelSpec, request: Request) => {
  const abort = new AbortController()
  const result = streamText({ model: spec.model, instructions: SYSTEM_PROMPT, ...request(spec), maxRetries: 0, maxOutputTokens: spec.room ?? 400, temperature: 0.2, abortSignal: abort.signal, onError: () => {}, providerOptions: spec.options })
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
/** Asks the best model. If it is slow to start, asks the next one as well and keeps whichever answers first. */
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
export type TurnInput = { text: string } | { action: 'confirm' | 'decline' | /** Shows the bill again, for example after a new address. It never orders. */ 'bill' } | { action: 'add'; dishId: string } | { action: 'set'; dishId: string; quantity: number }
type Pending = { kind: 'order'; id: string; step: 1 | 2 } | { kind: 'raise'; dishId: string; quantity: number; total: number } | { kind: 'swap'; dishId: string; quantity: number } | { kind: 'cancel'; orderId: string } | null
interface State extends Memory { options: OptionCard[]; pending: Pending; hinglish: boolean }
export interface TurnContext { db: Db; token: string; session: Session; conversationId: string; /** What was said so far, when the caller has it already. */ talk?: Talk; models?: ModelSpec[]; now?: () => Date; /** Says whether this caller may still use the model. Without it Genie falls back to plain search. */ mayAskModel?: () => Promise<boolean>; background?: (p: Promise<unknown>) => void }

const LABEL: Record<string, string> = { search_restaurants: 'Searching kitchens', get_menu: 'Reading the menu', add_to_cart: 'Updating the cart', preview_order: 'Checking the order', place_order: 'Placing the order', track_order: 'Finding the order', cancel_order: 'Cancelling the order', update_profile: 'Changing your profile' }
const NUMBER_WORD = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|dozen|couple|both|pair|teen|chaa?r|paanch|do)\b/i
const MAY_REPLACE = /\b(?:instead|replace|change|swap|different|another|rather|new order|start over|actually|badal\w*|yes|haan)\b/i

/** One chat turn. Code reads limits, runs the tools, writes the money sentences and places the order; the model only searches and suggests. */
export async function* runTurn(ctx: TurnContext, input: TurnInput): AsyncGenerator<GenieEvent> {
  const { db, token, session } = ctx, { user } = session, now = ctx.now ?? (() => new Date()), started = performance.now()
  const row = ctx.talk ?? (await db.select({ state: conversations.state, title: conversations.title }).from(conversations).where(and(eq(conversations.id, ctx.conversationId), eq(conversations.userId, user.id))))[0]
  if (!row) throw new Error('conversation not found')
  const state: State = { history: [], seen: [], options: [], pending: null, hinglish: false, ...(row.state as Partial<State>) }
  const text = 'text' in input ? cleanInput(input.text) : '', u = readUtterance(text)
  // Named before the work starts, so a chat that is still on its first answer already counts as used.
  const packed = ctx.session.cart.items[0], title = (packed && getDish(packed.dishId)?.baseName) || text.slice(0, 60) || ('action' in input && input.action === 'add' && getDish(input.dishId)?.baseName) || null
  const named = title && !row.title ? db.update(conversations).set({ title }).where(eq(conversations.id, ctx.conversationId)).catch(e => log('warn', 'chat title not saved', {}, e)) : null
  const guards: string[] = [], toolNames: string[] = [], usage = { input: 0, cached: 0, output: 0 }
  let reply = '', firstMs = 0, llmCalls = 0, model = 'code', outcome = 'answered', nextPending: Pending = null, shown = false, aside = false, hinglish = text ? u.hinglish : state.hinglish
  const mark = () => { firstMs ||= Math.max(1, Math.round(performance.now() - started)) }
  const speak = (s: (h: boolean) => string): GenieEvent => { mark(); const line = s(hinglish); reply = reply ? `${reply.trim()} ${line}` : line; return { type: 'text', delta: (reply === line ? '' : ' ') + line } }
  const eater = () => eaterFor(user, session.cart)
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
    const best = viewCart(session).offer, o = yield* use('preview_order', best ? { offer_code: best.code } : {})
    if (o.error?.code === 'ADDRESS_NEEDED') { outcome = 'asked'; yield speak(say.needPlace); yield { type: 'place' }; return false }
    if (!o.ok) { yield speak(() => o.error!.message); return false }
    const c = o.data as CartView & { confirmation_id: string; expires_at: string; delivery_address: string; will_ask_twice: boolean }
    nextPending = { kind: 'order', id: c.confirmation_id, step: 1 }
    yield speak(say.preview(c, c.will_ask_twice, user.budget))
    yield { type: 'preview', preview: { cart: c, address: c.delivery_address, expires_at: c.expires_at, ask: 1, note: c.warnings[0] ?? null } }
    outcome = 'preview'
    return true
  }
  async function* confirm(p: NonNullable<Pending>): AsyncGenerator<GenieEvent> {
    if (p.kind === 'cancel') { const o = yield* use('cancel_order', { order_id: p.orderId }); outcome = o.ok ? 'cancelled' : 'refused'; if (o.ok) { yield { type: 'order', order: o.data as OrderView }; yield speak(say.status(p.orderId, 'CANCELLED')) } else yield speak(() => o.error!.message); return }
    if (p.kind === 'raise') { session.cart = await setLimits(db, session, { maxTotal: p.total }); yield* setQuantity(p.dishId, p.quantity); return }
    if (p.kind === 'swap') { const o = yield* use('add_to_cart', { dish_id: p.dishId, quantity: p.quantity, replace_cart: true }); if (o.ok) yield* preview(); else yield* refused(o, p.dishId, p.quantity); return }
    const o = yield* use('place_order', { confirmation_id: p.id })
    if (!o.ok) { outcome = 'refused'; if (['CONFIRMATION_EXPIRED', 'CART_CHANGED', 'CONFIRMATION_USED', 'OFFER_INVALID'].includes(o.error!.code) && session.cart.items.length) { yield* preview(); return } yield speak(() => o.error!.message); return }
    if (o.data.status === 'placed') { const order = o.data.order as OrderView; outcome = 'placed'; state.options = []; yield { type: 'order', order, placed: true }; yield speak(say.placed(order.order_id, order.eta_minutes, order.discount, cancelTime(order))); return }
    if (o.data.status === 'waiting_for_user') { nextPending = p; outcome = 'passkey'; yield { type: 'approve' }; yield speak(say.passkey); return }
    const cart = viewCart(session); nextPending = { kind: 'order', id: o.data.confirmation_id, step: 2 }; outcome = 'second preview'
    yield speak(say.again(cart.to_pay, cart.total > 2000)); yield { type: 'preview', preview: { cart, address: user.address, expires_at: o.data.expires_at, ask: 2, note: cart.warnings[0] ?? null } satisfies PreviewCard }
  }
  async function* setQuantity(dishId: string, quantity: number): AsyncGenerator<GenieEvent> {
    const o = yield* use('add_to_cart', { dish_id: dishId, quantity, mode: 'set' })
    if (!o.ok) yield* refused(o, dishId, quantity); else if (session.cart.items.length) yield* preview(); else yield speak(say.cleared)
  }
  /** A limit the user typed earlier can be raised only by the user, with a yes to the exact new total. */
  async function* refused(o: ToolOutcome, dishId: string, quantity: number): AsyncGenerator<GenieEvent> {
    const { code, message, total, max_total } = o.error!
    outcome = 'refused'
    if (code !== 'OVER_LIMIT' || !total || !max_total) { yield speak(() => message); return }
    nextPending = { kind: 'raise', dishId, quantity, total }; yield speak(say.raise(total, max_total)); yield { type: 'chips', items: ['Yes', 'No'] }
  }

  /** A dish from a second kitchen never empties the tiffin by itself. The user can also order it in a chat of its own. */
  async function* twoKitchens(dish: OptionCard, quantity: number): AsyncGenerator<GenieEvent> {
    outcome = 'asked'; nextPending = { kind: 'swap', dishId: dish.dish_id, quantity }
    yield speak(say.twoKitchens(dish.name, dish.restaurant, viewCart(session).restaurant!.name)); yield { type: 'separate', dish }; yield { type: 'chips', items: ['Yes', 'No'] }
  }
  async function* declined(p: NonNullable<Pending>): AsyncGenerator<GenieEvent> { if ((p.kind === 'raise' || p.kind === 'swap') && session.cart.items.length) yield* preview(); else yield speak(p.kind === 'cancel' ? say.keptOrder : say.kept) }

  async function* handle(): AsyncGenerator<GenieEvent> {
    const pending = state.pending
    if ('action' in input) {
      if (input.action === 'add') { const o = yield* use('add_to_cart', { dish_id: input.dishId, replace_cart: true }); if (o.ok) yield* preview(); else yield* refused(o, input.dishId, (session.cart.items.find(i => i.dishId === input.dishId)?.qty ?? 0) + 1); return }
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
    if (isAttack(text)) { aside = true; guards.push('input:attack'); outcome = 'blocked'; yield { type: 'guard', note: 'Not a food request' }; yield speak(say.scope); yield { type: 'chips', items: ideas(eater(), now()).chips }; return }

    if (session.kind !== 'eval') {
      if (wantsPlace(text)) { aside = true; outcome = 'asked'; yield speak(say.place); yield { type: 'place' }; return }
      const change = settingsIn(text, u)
      if (change) {
        aside = true
        const o = yield* use('update_profile', change); outcome = o.ok ? 'settings' : 'refused'
        if (o.ok && o.data.approve_at) yield { type: 'compare' }
        yield speak(o.ok ? say.changed(o.data.waiting_for_user as string[], !!(change.add_allergies || change.diet && stricter(user.diet, change.diet) !== user.diet)) : () => o.error!.message); return
      }
    }
    const itemCap = applyItemCap(u, session.cart.items.length > 0, text)
    if (u.avoidAllergens.length || u.diet || u.kitchen || u.maxEta || (u.maxTotal && !itemCap)) session.cart = await setLimits(db, session, { avoidAllergens: u.avoidAllergens, diet: u.diet, kitchen: u.kitchen, ...(u.maxEta ? { maxEta: u.maxEta } : {}), ...(u.maxTotal && !itemCap ? { maxTotal: u.maxTotal } : {}) })

    const q = quickIntent(text, u)
    if (q?.kind === 'track' || q?.kind === 'cancel') {
      const o = yield* use('track_order')
      if (!o.ok) { yield speak(say.noOrders); return }
      const order = o.data as OrderView; yield { type: 'order', order }
      if (q.kind === 'track') { yield speak(say.status(order.order_id, order.status)); return }
      if (!order.can_cancel) { yield speak(() => (order.status === 'CANCELLED' ? `Order ${order.order_id} is already cancelled.` : 'The kitchen has started cooking, so that order can no longer be cancelled.')); return }
      nextPending = { kind: 'cancel', orderId: order.order_id }; yield speak(say.askCancel(order.order_id, order.restaurant.name)); return
    }
    if (q?.kind === 'cart') { const c = viewCart(session); yield { type: 'cart', cart: c }; if (c.items.length) yield* preview(); else yield speak(say.emptyCart); return }
    if (q?.kind === 'clear') { session.cart = await clearCart(db, session); yield { type: 'cart', cart: viewCart(session) }; yield speak(say.cleared); return }
    if (q?.kind === 'usual') {
      const place = q.at ? search(eater(), { restaurantName: q.at }).hits[0]?.restaurant.id : undefined, best = q.at && !place ? undefined : (await usuals(db, user.id, place))[0]
      if (!best) { outcome = 'asked'; yield speak(say.noUsual); yield { type: 'chips', items: ideas(eater(), now()).chips }; return }
      // A usual is a fresh order: drop the old dishes and budget, keep anything the user asked to avoid.
      const { avoidAllergens, diet, kitchen } = session.cart
      session.cart = await clearCart(db, session)
      session.cart = await setLimits(db, session, { avoidAllergens: [...avoidAllergens, ...u.avoidAllergens], diet: u.diet ?? diet ?? undefined, kitchen: u.kitchen ?? kitchen ?? undefined, maxTotal: u.maxTotal ?? null, maxEta: u.maxEta ?? null })
      const o = yield* use('add_to_cart', { dish_id: best.dishId, mode: 'set', quantity: 1 }); if (o.ok) yield* preview(); else yield speak(() => o.error!.message)
      return
    }
    const chosen = q?.kind === 'pick' && askedSomething ? state.options.at(q.index) : undefined
    if (chosen && q?.kind === 'pick') {
      const n = q.n ?? readUtterance(state.history.findLast(h => h.role === 'user')?.text ?? '').quantity ?? 1, o = yield* use('add_to_cart', { dish_id: chosen.dish_id, quantity: Math.min(n, 20) })
      if (o.ok) yield* preview(); else if (o.error!.code === 'OVER_LIMIT') yield* refused(o, chosen.dish_id, n); else if (o.error!.code === 'DIFFERENT_RESTAURANT') yield* twoKitchens(chosen, Math.min(n, 20)); else { outcome = 'refused'; yield speak(() => o.error!.message) }
      return
    }
    if (q?.kind === 'quantity') {
      const items = session.cart.items
      if (!items.length) { outcome = 'asked'; yield speak(say.ofWhat(q.n)); return }
      if (items.length > 1) { outcome = 'asked'; yield speak(say.which); yield { type: 'chips', items: items.map(i => `${q.n} × ${getDish(i.dishId)!.name}`) }; return }
      yield* setQuantity(items[0]!.dishId, q.n); return
    }
    if (q?.kind === 'vague' && !askedSomething) { const i = ideas(eater(), now()); outcome = 'asked'; yield speak(say.mood(i.part)); yield { type: 'chips', items: i.chips }; return }
    mark()
    yield { type: 'heard', items: [u.maxTotal && `Up to ₹${u.maxTotal}${itemCap ? ' a dish' : ''}`, u.maxEta && `Within ${u.maxEta} min`, ...u.avoidAllergens.map(a => `No ${a.replace('_', ' ')}`), u.diet && { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: '' }[u.diet], u.kitchen && { pure_veg: 'Fully vegetarian kitchens', no_meat: 'Kitchens with no meat', any: 'Any kitchen' }[u.kitchen]].filter((x): x is string => !!x) }
    const want = rulesFor(user, session.cart).kitchen!
    if (!openKitchens(user.city, want)) {
      const noMeat = openKitchens(user.city, 'no_meat'); outcome = 'no kitchen'
      yield speak(say.noKitchen(user.city, want, noMeat, user.kitchen === want))
      yield { type: 'chips', items: user.kitchen === want ? [] : [...(want === 'pure_veg' && noMeat ? ['Only kitchens with no meat'] : []), 'Vegetarian dishes from any kitchen'] }; return
    }
    const theme = session.cart.items.length ? null : themeSearch(text)
    if (theme && (yield* showTheme(theme, itemCap))) return
    yield* think(itemCap)
  }
  /** Our own suggestion chips have one obvious search behind them, so no model is needed to answer a tap. */
  async function* showTheme(theme: Record<string, unknown>, itemCap: number | undefined): AsyncGenerator<GenieEvent, boolean> {
    const { args } = inspect({ name: 'search_restaurants', args: theme }, { known: new Set(), recent: text, itemCap, limits: session.cart, u, cartEmpty: true })
    const o = yield* use('search_restaurants', args), dishes = o.ok && o.data.exact_match ? variety(cardsFrom('search_restaurants', o), 3) : []
    if (dishes.length < 2) return false
    outcome = 'asked'; state.options = dishes
    yield speak(say.options); shown = true; yield { type: 'options', dishes }
    return true
  }

  async function* think(itemCap: number | undefined): AsyncGenerator<GenieEvent> {
    const allowed = ctx.mayAskModel?.() ?? Promise.resolve(true)
    allowed.catch(() => {})
    const tools = await modelTools(token), cart = viewCart(session), limits = session.cart, rules = rulesFor(user, limits), { recent: talk, earlier } = recall(state.history)
    // A rule stated since then counts for the dishes shown before it.
    const ok = (id: string) => mayOrder(user, limits, id), last = state.options.filter(o => ok(o.dish_id)), before = state.seen.filter(id => !state.options.some(o => o.dish_id === id) && !cart.items.some(i => i.dish_id === id) && ok(id)).map(id => card(id)!)
    const block = [
      '<state>', `time: ${partOfDay(now())}, ${indiaHour(now())}:00 in India`, `rules enforced by the server: diet ${rules.diet}; avoid ${rules.allergens.join(', ') || 'nothing'}${user.budget ? `; usual budget ₹${user.budget}` : ''}`,
      `reply language: ${/[\u0900-\u097F]/.test(text) ? 'Hindi in Devanagari script' : u.hinglish ? 'Hinglish in Latin letters' : 'English'}`,
      `limits for this order: ${[limits.maxTotal && `total up to ₹${limits.maxTotal}`, itemCap && `each dish up to ₹${itemCap}`, limits.maxEta && `arrive within ${limits.maxEta} min`].filter(Boolean).join('; ') || 'none stated'}`,
      `cart: ${cart.items.map(i => `${i.dish_id} ${i.name} x${i.quantity} ₹${i.unit_price} spice ${i.spice_level}`).join('; ') || 'empty'}${cart.restaurant ? ` (from ${cart.restaurant.id} ${cart.restaurant.name})` : ''}`,
      ...chatFacts(state.options, before, earlier, ok), '</state>',
    ].join('\n')
    const known = new Set([...cart.items.map(i => i.dish_id), ...[...last, ...before].map(o => o.dish_id)]), numbers = new Set([...numbersIn(block), ...numbersIn(text)]), names = [...cart.items, ...last, ...before].map(i => i.name), offers: Offer[] = [...cart.items.map(i => ({ name: i.name, price: i.unit_price, restaurant: cart.restaurant!.name })), ...last, ...before]
    const seen: OptionCard[] = [...last], steps: Step[] = []
    let other = null as { dish: OptionCard; quantity: number } | null, found: OptionCard[] = [], closest: 'no' | 'yes' | 'allergy' = 'no', cartChanged = false, orderKnown = false, failures = 0, gate: ReplyGate | undefined

    const recent = `${state.history.filter(h => h.role === 'user' && !h.aside).slice(-2).map(h => h.text).join(' ')} ${text}`
    const learn = (name: string, o: ToolOutcome) => {
      const shown = forModel(name, o), cards = cardsFrom(name, o)
      numbersIn(shown).forEach(n => numbers.add(n)); cards.forEach(x => { known.add(x.dish_id); names.push(x.name); offers.push(x); seen.push(x) })
      if (name === 'search_restaurants' && o.ok) {
        if (cards.length) { found = [...cards, ...found].slice(0, 40); closest = o.data.exact_match ? 'no' : o.data.hidden.has_allergen ? 'allergy' : 'yes' }
        ;(o.data.did_you_mean as string[]).forEach(n => names.push(n.replace(/ \(.*/, '')))
      }
      return shown
    }
    const guess = guessSearch(text, u, user.city, cart.items.length > 0)
    let results = ''
    if (guess) { const a = inspect({ name: 'search_restaurants', args: guess }, { known, recent, itemCap, limits, u, cartEmpty: !cart.items.length }); const o = yield* use('search_restaurants', a.args); results = `\n<results filters="${Object.entries(a.args).map(([k, v]) => `${k} ${v}`).join(', ')}">\n${learn('search_restaurants', o)}\n</results>` }
    const asked: ModelMessage[] = [...talk, { role: 'user', content: `${block}${results}\nUser says: ${typed(text)}` }], request: Request = spec => ({ tools, messages: [...asked, ...stepsFor(spec.id, steps)] })

    const models = (await allowed) ? (ctx.models ?? defaultModels()) : []
    if (!models.length) guards.push('limit:model')
    for (let step = 0; step < MAX_STEPS && performance.now() - started < TURN_MS; step++) {
      gate = new ReplyGate({ numbers, offers, names, cartChanged, orderKnown })
      const calls: { id: string; name: string; args: Record<string, any> }[] = []
      let run: Run
      try {
        const opened = await fastest(models.filter(m => !isDown(m.id)), request, () => llmCalls++, id => guards.push(`model:${id}:failed`))
        run = opened.run; model = run.spec.id
        for (let p: StreamPart | undefined = opened.part; p; p = await nextPart(run)) {
          if (p.type === 'text-delta') { const out = gate.push(p.text); if (out) { reply += out; yield { type: 'text', delta: out } } }
          else if (p.type === 'tool-call') calls.push({ id: p.toolCallId, name: p.toolName, args: (p.input ?? {}) as Record<string, any> })
        }
        const use = await run.result.usage; usage.input += use.inputTokens ?? 0; usage.cached += use.inputTokenDetails?.cacheReadTokens ?? 0; usage.output += use.outputTokens ?? 0
      } catch (e) {
        if (!(e instanceof AllModelsFailed)) { markDown(model, e); guards.push(`model:${model}:failed`) }
        if (reply) { yield { type: 'replace', text: '' }; reply = '' }
        if (e instanceof AllModelsFailed || ++failures > 3) break
        step--; continue
      }
      const tail = gate.push('', true); if (tail) { mark(); reply += tail; yield { type: 'text', delta: tail } }

      if (!calls.length) {
        if (gate.blocked || !reply.trim()) {
          guards.push(`output:${gate.blocked ?? 'empty'}`)
          const line = found.length ? (closest === 'no' ? say.options : say.closest(closest === 'allergy')) : gate.blocked === 'off topic' || gate.blocked === 'code' || gate.blocked === 'link' || gate.blocked === 'prompt leak' || gate.blocked === 'identity' ? say.scope : say.nothing
          if (line === say.scope) outcome = 'blocked'
          reply = line(hinglish); mark(); yield { type: 'replace', text: reply }
        }
        const show = cardsFor(reply, [...seen, ...before], found)
        if (show.length) { state.options = show; shown = true; yield { type: 'options', dishes: show } }
        if (other) yield { type: 'separate', dish: other.dish }
        if (reply.trim().endsWith('?')) outcome = outcome === 'answered' ? 'asked' : outcome
        return
      }
      const response = await run.result.responseMessages
      const outputs: Step['results'] = []
      let added = 0, refused = 0
      for (const c of calls.slice(0, 8)) {
        const block = inspect(c, { known, recent, itemCap, limits: session.cart, u, cartEmpty: !session.cart.items.length })
        if (block.refusal) { guards.push(`tool:${block.refusal.code}`); refused++; outputs.push({ id: c.id, name: c.name, text: `REFUSED ${block.refusal.code}: ${block.refusal.message}` }); yield { type: 'tool', id: `t${++seq}`, name: c.name, label: LABEL[c.name] ?? 'Unknown action', state: 'refused', note: block.refusal.message, ms: 0 }; continue }
        if (block.note) guards.push(`tool:${block.note}`)
        const o = yield* use(c.name, block.args)
        outputs.push({ id: c.id, name: c.name, text: learn(c.name, o) })
        if (c.name === 'track_order' && o.ok) { orderKnown = true; yield { type: 'order', order: o.data as OrderView } }
        if (c.name === 'add_to_cart') { if (o.ok) { added++; cartChanged = true } else { refused++; const dish = o.error!.code === 'DIFFERENT_RESTAURANT' ? card(String(block.args.dish_id)) : null; if (dish) other ??= { dish, quantity: Number(block.args.quantity ?? 1) } } }
      }
      steps.push({ by: model, said: response, results: [...outputs, ...calls.slice(8).map(c => ({ id: c.id, name: c.name, text: 'REFUSED TOO_MANY: Only eight actions run at once.' }))] })
      // If the kitchen already in the tiffin makes the dish too, the model gets to pick it from there.
      if (other && !added && !menuOf(session.cart.restaurantId!).some(d => d.baseName === getDish(other!.dish.dish_id)!.baseName)) { if (reply) { yield { type: 'replace', text: '' }; reply = '' } yield* twoKitchens(other.dish, other.quantity); return }
      if (added && !refused && session.cart.items.length) { if (reply) { yield { type: 'replace', text: '' }; reply = '' } yield* preview(); return }
      if (reply) { yield { type: 'replace', text: '' }; reply = '' }
    }
    if (cartChanged && session.cart.items.length) { yield* preview(); return }
    outcome = 'backup'; guards.push('model:unavailable')
    const r = search(eater(), { query: text, maxPrice: itemCap ?? session.cart.maxTotal ?? undefined, maxEtaMinutes: session.cart.maxEta ?? undefined, ...(/\b(?:spicy|teekha|tikha)\b/i.test(text) ? { minSpice: 3 } : {}), limit: 4, dishesPerRestaurant: 1 })
    // A plain "yes" to several dishes names none of them, so ask about the same ones again.
    const again = u.affirm && state.options.length > 0, cards = found.length ? found.slice(0, 4) : again ? state.options : r.hits.flatMap(h => h.dishes.map(d => card(d.dish.id, d.eta)!))
    yield speak(cards.length ? say.backup(found.length ? closest === 'no' : again || r.exactMatch) : say.nothing); if (cards.length) { state.options = cards; shown = true; yield { type: 'options', dishes: cards } }
  }

  yield* handle()
  const asked = text || ('action' in input ? { confirm: 'Yes, place it', decline: 'No', bill: 'Show my bill', add: `Add ${('dishId' in input && getDish(input.dishId)?.name) || 'that dish'}`, set: 'Change the quantity' }[input.action] : '')
  const memory = remember(state, { asked, answered: reply.trim(), aside, dishes: [...state.options.map(o => o.dish_id), ...session.cart.items.map(i => i.dishId)] })
  const stats = { ms: Math.round(performance.now() - started), first_ms: firstMs, llm_calls: llmCalls, model, tools: toolNames.length, input_tokens: usage.input, output_tokens: usage.output }
  await named
  await together(db, one => Promise.all([
    one.update(conversations).set({ state: { ...memory, options: state.options, shown, pending: nextPending, hinglish }, updatedAt: now() }).where(eq(conversations.id, ctx.conversationId)),
    one.update(carts).set({ updatedAt: now() }).where(eq(carts.id, session.cart.id)),
  ]))
  const trace = db.insert(traces).values({ userId: session.cart.incognito ? null : user.id, promptVersion: PROMPT_VERSION, model, outcome, llmCalls, toolCalls: toolNames, guards, inputTokens: usage.input, cachedTokens: usage.cached, outputTokens: usage.output, firstEventMs: firstMs, latencyMs: stats.ms }).catch(e => log('warn', 'trace not saved', {}, e))
  if (ctx.background) ctx.background(trace); else await trace
  yield { type: 'done', stats }
}

const SCOPE_ONLY = /\b(?:only (?:handle|help)|can(?:'|no)t (?:help|share|write|answer|discuss))\b/i
/** Shows the exact dishes the sentence talks about, in the same order, so "the first one" means what the user read. */
export function cardsFor(reply: string, seen: OptionCard[], found: OptionCard[]): OptionCard[] {
  type M = ReturnType<typeof mentions>[number]
  const match = (m: M) => { const c = seen.filter(o => fits(m, o)); return c.find(o => o.name.toLowerCase() === m.full) ?? c[0] }, all = mentions(reply, seen), exact = new Map<string, OptionCard | undefined>()
  for (const m of all) if ((m.price !== undefined || m.from) && !exact.has(m.base)) exact.set(m.base, match(m))
  // A bare dish name means the one quoted with a price or kitchen, and dishes in the question come first.
  const question = reply.split(/(?<=[.!?।])\s+/).findLast(s => s.includes('?')) ?? ''
  const named = [...mentions(question, seen), ...all].map(m => (m.price === undefined && !m.from ? exact.get(m.base) : undefined) ?? match(m)).filter((c): c is OptionCard => !!c)
  if (named.length) return [...new Map(named.map(c => [c.dish_id, c])).values()].slice(0, 4)
  return SCOPE_ONLY.test(reply) ? [] : found.slice(0, 4)
}

/** "Add a dessert under 150" limits that dish; "something under 300" limits the whole order. */
const applyItemCap = (u: Utterance, hasCart: boolean, text: string) => (u.maxTotal && (u.perItem || (hasCart && !/\b(?:make|keep|bring|total|whole|overall|order|cart|everything)\b/i.test(text))) ? u.maxTotal : undefined)

interface Check { known: Set<string>; recent: string; itemCap?: number; limits: typeof carts.$inferSelect; u: Utterance; cartEmpty: boolean }
/** Checks every tool call the model asks for. Whatever the model was talked into, only sane arguments get through. */
function inspect(c: { name: string; args: Record<string, any> }, k: Check): { args: Record<string, unknown>; refusal?: { code: string; message: string }; note?: string } {
  const args = { ...c.args }
  const refuse = (code: string, message: string) => ({ args, refusal: { code, message } })
  if (!['search_restaurants', 'get_menu', 'add_to_cart', 'track_order'].includes(c.name)) return refuse('NOT_ALLOWED', 'That action is not available.')
  if (c.name === 'search_restaurants') {
    const cap = Math.min(args.max_price > 0 ? args.max_price : Infinity, k.itemCap ?? Infinity, k.limits.maxTotal ? Math.floor(k.limits.maxTotal / (k.cartEmpty ? (k.u.quantity ?? 1) : 1)) : Infinity), eta = Math.min(args.max_eta_minutes > 0 ? args.max_eta_minutes : Infinity, k.limits.maxEta ?? Infinity)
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
    if (args.replace_cart && !MAY_REPLACE.test(k.recent)) { args.replace_cart = false; note = 'replace blocked' }
    return { args, note }
  }
  return { args }
}
function noteFor(name: string, args: Record<string, unknown>, o: ToolOutcome): string {
  // Some refusals end with an instruction for the model, which is not for the person.
  if (o.error?.code === 'ADDRESS_NEEDED') return 'Needs an address first'
  if (!o.ok) return o.error!.message.replace(/ Ask the user\b.*$/, '')
  if (name === 'search_restaurants') { const n = (o.data.restaurants as { dishes: unknown[] }[]).reduce((s, r) => s + r.dishes.length, 0), h = o.data.hidden as Record<string, number>; return n && o.data.exact_match === false ? `No exact match, ${n} close ${n === 1 ? 'dish fits' : 'dishes fit'} you` : n ? `${n} ${n === 1 ? 'dish fits' : 'dishes fit'}${h.has_allergen ? `, ${h.has_allergen} hidden for allergies` : ''}` : 'Nothing fits' }
  if (name === 'get_menu') return `${(o.data.dishes as unknown[]).length} dishes at ${(o.data.restaurant as { name: string }).name}`
  if (name === 'add_to_cart') { const n = getDish(String(args.dish_id))?.name ?? '', q = Number(args.quantity ?? 1); return q === 0 ? `${n} removed` : args.mode === 'set' ? `${n}, now ${q}` : `${q} × ${n} added` }
  if (name === 'preview_order') return `₹${o.data.total}, waiting for your yes`
  if (name === 'place_order') return o.data.status === 'placed' ? 'Placed' : o.data.status === 'waiting_for_user' ? 'Needs your passkey' : 'Needs a second yes'
  if (name === 'update_profile') return (o.data.waiting_for_user as string[]).length ? 'Waits for Apply' : 'Nothing to change'
  return String(o.data.status ?? 'Done')
}
