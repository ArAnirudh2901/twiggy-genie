import { and, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { normaliseAllergens } from '@/domain/allergens'
import { getDish, twinsOf } from '@/domain/catalog'
import { stricter, stricterKitchen } from '@/domain/policy'
import { CITIES, DIETS, KITCHENS } from '@/domain/types'
import { SITE } from '@/site'
import { setTaste } from './account'
import { deliverTo, placeInput, placeOf, voidBills, type Session, type User } from './auth'
import { loosen, rulesFor, setLimits } from './commerce'
import { atomic, type Db } from './db/client'
import { carts, changes, users, type ProfileChange, type Tightened } from './db/schema'
import { AppError } from './errors'
import { spend } from './limits'

/**
 * How an agent changes someone's settings. Nothing in the profile changes until the person has seen the old and the new value next to each other on our own page and pressed Apply.
 * An agent can be tricked, and it can claim a yes that nobody gave. A stricter food rule already holds for the cart in use while it waits, so waiting never makes an order less safe.
 */
export const CHANGE_MS = 10 * 60_000
const words = z.array(z.string().trim().min(1).max(40)).min(1).max(10), dishes = z.array(z.string().regex(/^D\d{4}$/, 'Use an exact dish id such as D0001.')).min(1).max(10)
/** Some AI providers refuse a whole tool list over words such as anyOf, so these are not published. The checks themselves stay. */
const published = <T extends z.ZodType>(schema: T, simple: object = {}): T => schema.meta({ additionalProperties: undefined, anyOf: undefined, ...simple }) as T
export const changeInput = published(z.strictObject({
  name: z.string().trim().min(1).max(60).optional(),
  diet: z.enum(DIETS).optional().describe('"nonveg" means they eat everything'), kitchen: z.enum(KITCHENS).optional().describe('Which kitchens may cook for them'),
  budget: published(z.number().int().min(0).max(100_000).nullable(), { type: 'integer', minimum: 0, maximum: 100_000 }).transform(b => b || null).optional().describe('Usual budget for one order in rupees. 0 removes it.'),
  add_allergies: words.optional(), remove_allergies: words.optional(),
  address: published(z.strictObject({ address: z.string().trim().min(8).max(200), city: z.enum(CITIES).optional(), recipient: published(z.string().trim().max(60).nullable(), { type: 'string', maxLength: 60 }).optional().describe('Name of the person who gets the food, when it is someone else') })).optional().describe('A new delivery address'),
  saved_place: z.number().int().min(1).max(8).optional().describe('Deliver to a saved place. Its number is in get_profile.'),
  like_dishes: dishes.optional(), dislike_dishes: dishes.optional(), forget_dishes: dishes.optional().describe('Removes a like or a dislike'),
}))
export type ChangeInput = z.infer<typeof changeInput>

const LINES = ['name', 'diet', 'allergens', 'kitchen', 'budget', 'address', 'marks'] as const
export type Line = (typeof LINES)[number]
type Patch = Partial<ProfileChange>
const pick = (u: Patch, line: Line): Patch => (line === 'address' ? { address: u.address, city: u.city, recipient: u.recipient } : { [line]: u[line] })
const byId = (marks: ProfileChange['marks']): ProfileChange['marks'] => Object.fromEntries(Object.entries(marks).sort(([a], [b]) => (a < b ? -1 : 1)))
/** The same line as it is in the profile now. For dishes that is only the ones the change names. */
const current = (u: User, line: Line, change: Patch): Patch => (line === 'marks' ? { marks: byId(Object.fromEntries(Object.keys(change.marks!).map(id => [id, (['loved', 'disliked'] as const).find(v => twinsOf(id).some(t => u[v].includes(t))) ?? null]))) } : pick(u, line))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const linesIn = (p: Patch) => LINES.filter(l => l in p)
/** `names` holds the dishes that the lines name by id. `tight` says that a cart follows a stricter rule until the answer. */
export interface Waiting { id: string; tight: boolean; expires_at: string; lines: { line: Line; before: Patch; after: Patch }[]; names: Record<string, string> }
export const toWaiting = (c: Pick<typeof changes.$inferSelect, 'id' | 'before' | 'after' | 'expiresAt' | 'tightened'>): Waiting => ({ id: c.id, tight: !!c.tightened, expires_at: c.expiresAt.toISOString(), lines: linesIn(c.after).map(line => ({ line, before: pick(c.before, line), after: pick(c.after, line) })), names: Object.fromEntries(Object.keys(c.after.marks ?? {}).map(id => [id, getDish(id)?.name ?? id])) })
const open = (userId: string, now: Date) => and(eq(changes.userId, userId), isNull(changes.decidedAt), gt(changes.expiresAt, now))
/** The change that waits for this person's answer, if there is one. */
export async function openChange(db: Db, userId: string, now = new Date()): Promise<Waiting | null> { const [c] = await db.select().from(changes).where(open(userId, now)); return c ? toWaiting(c) : null }

/** Everything an app may know about the person it orders for. */
export const profileOf = (u: User) => {
  const named = (ids: string[]) => ids.map(id => ({ dish_id: id, name: getDish(id)?.name ?? id }))
  return {
    name: u.name, diet: u.diet, allergies: u.allergens, kitchen: u.kitchen, budget: u.budget, city: u.city, address: u.address, recipient: u.recipient, address_confirmed: u.pinned,
    saved_places: u.places.map((p, i) => ({ number: i + 1, address: p.address, city: p.city, recipient: p.recipient, in_use: same(pick(u, 'address'), { address: p.address, city: p.city, recipient: p.recipient }) })), liked: named(u.loved), disliked: named(u.disliked),
  }
}

/** The cart in use follows a stricter rule while the question waits, so nothing that breaks it can be ordered in the meantime. What the last question did to its cart is taken back first. */
async function tighten(tx: Db, session: Session, user: User, after: Patch, last?: Tightened | null): Promise<Tightened | null> {
  const back = await loosen(tx, last), cart = back?.id === session.cart.id ? back : (await tx.select().from(carts).where(eq(carts.id, session.cart.id)).for('update'))[0]
  if (!cart) return null
  const now = rulesFor(user, cart), allergens = (after.allergens ?? []).filter(a => !now.allergens.includes(a)), diet = after.diet && stricter(now.diet, after.diet) !== now.diet ? after.diet : undefined, kitchen = after.kitchen && stricterKitchen(now.kitchen!, after.kitchen) !== now.kitchen ? after.kitchen : undefined
  session.cart = cart
  if (!allergens.length && !diet && !kitchen) return null
  session.cart = await setLimits(tx, { user, cart }, { avoidAllergens: allergens, diet, kitchen })
  return { cart: cart.id, allergens, ...(diet ? { diet: [cart.diet, diet] } : {}), ...(kitchen ? { kitchen: [cart.kitchen, kitchen] } : {}) }
}
/** Puts the change in front of the person. `session` is updated with the cart, which may now follow a stricter rule. */
export async function askForChange(db: Db, session: Session, a: ChangeInput, now = new Date()): Promise<Waiting | null> {
  const userId = session.user.id
  await spend(db, 'change', userId, now.getTime())
  const marks = byId(Object.fromEntries(([[a.like_dishes, 'loved'], [a.dislike_dishes, 'disliked'], [a.forget_dishes, null]] as const).flatMap(([ids, verdict]) => (ids ?? []).map(id => [id, verdict] as const))))
  for (const id of Object.keys(marks)) if (!getDish(id)) throw new AppError('NOT_FOUND', `No dish has the id ${id}.`)
  return atomic(db, async tx => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('no key update')
    if (!u) throw new AppError('UNAUTHORISED', 'Please log in.')
    // What the person changed themselves in the meantime is not asked for again, and not undone.
    const [last] = await tx.select().from(changes).where(and(eq(changes.userId, userId), isNull(changes.decidedAt))), was = last && last.expiresAt > now ? last : undefined, kept: Patch = Object.assign({}, ...(was ? linesIn(was.after).filter(l => same(current(u, l, was.after), pick(was.before, l))).map(l => pick(was.after, l)) : [])), ask: Patch = {}
    for (const k of ['name', 'diet', 'kitchen', 'budget'] as const) if (a[k] !== undefined) Object.assign(ask, { [k]: a[k] })
    if (a.add_allergies || a.remove_allergies) {
      const gone = new Set(normaliseAllergens(a.remove_allergies ?? [])); ask.allergens = normaliseAllergens([...(kept.allergens ?? u.allergens), ...(a.add_allergies ?? [])]).filter(x => !gone.has(x))
      if (ask.allergens.length > 30) throw new AppError('QUANTITY_LIMIT', 'That is more allergies than one profile can hold.')
    }
    if (a.saved_place) { const p = u.places[a.saved_place - 1]; if (!p) throw new AppError('NOT_FOUND', `There is no saved place number ${a.saved_place}.`); Object.assign(ask, pick(p, 'address')) }
    if (a.address) Object.assign(ask, { address: a.address.address, city: a.address.city ?? u.city, recipient: a.address.recipient || null })
    if (Object.keys(marks).length) ask.marks = byId({ ...kept.marks, ...marks })
    if (!Object.keys(ask).length) return was ? toWaiting(was) : null
    // Asking twice adds to one question. It gets a new id, so nobody can say yes to something they have not seen.
    const after: Patch = { ...kept, ...ask }
    if (after.marks) { const has = current(u, 'marks', after).marks!; after.marks = byId(Object.fromEntries(Object.entries(after.marks).filter(([id, v]) => has[id] !== v))); if (!Object.keys(after.marks).length) delete after.marks }
    for (const l of linesIn(after)) if (same(l === 'allergens' ? { allergens: [...after.allergens!].sort() } : pick(after, l), l === 'allergens' ? { allergens: [...u.allergens].sort() } : current(u, l, after))) for (const k of Object.keys(pick(after, l))) delete after[k as keyof Patch]
    await tx.update(changes).set({ decidedAt: now, approved: false }).where(and(eq(changes.userId, userId), isNull(changes.decidedAt)))
    const lines = linesIn(after), tightened = await tighten(tx, session, u, after, last?.tightened)
    return lines.length ? toWaiting((await tx.insert(changes).values({ userId, before: Object.assign({}, ...lines.map(l => current(u, l, after))), after, tightened, createdAt: now, expiresAt: new Date(now.getTime() + CHANGE_MS) }).returning())[0]!) : null
  })
}
export const approveAt = (id: string) => `${SITE}/genie?change=${id}`

export const decisionInput = z.object({ allow: z.array(z.enum(LINES)).max(LINES.length), place: placeInput.optional() })
/** The person's own answer, from their own login. It counts once, and only while the old values on the page are still true. */
export async function decideChange(db: Db, userId: string, id: string, { allow, place }: z.infer<typeof decisionInput>, now = new Date()): Promise<void> {
  await atomic(db, async tx => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('no key update')
    const [c] = u ? await tx.update(changes).set({ decidedAt: now, approved: allow.length > 0 }).where(and(eq(changes.id, id), open(userId, now))).returning() : []
    if (!u || !c) throw new AppError('NOT_FOUND', 'This request has ended or changed. Ask your app to send it again.')
    // From here on the profile alone says what holds, whatever the answer was.
    await loosen(tx, c.tightened)
    const set: Partial<typeof users.$inferInsert> = {}
    for (const line of new Set(allow)) {
      if (!linesIn(c.after).includes(line)) throw new AppError('INVALID_INPUT', 'That was not part of this request.')
      if (!same(current(u, line, c.after), pick(c.before, line))) throw new AppError('CONFLICT', 'Your profile changed in the meantime. Ask your app to send it again.')
      if (line === 'marks') { let v = u; for (const [dish_id, verdict] of Object.entries(c.after.marks!)) v = { ...v, ...(await setTaste(tx, v, { dish_id, verdict })) }; continue }
      if (line !== 'address') { Object.assign(set, pick(c.after, line)); continue }
      // The person typed a saved place and set its pin themselves, so its location is known.
      const known = place ? placeOf(place) : u.places.find(p => same(pick(p, 'address'), pick(c.after, 'address')))
      if (!known) throw new AppError('ADDRESS_NEEDED', 'Share the location of this address first.')
      Object.assign(set, deliverTo(u, known))
    }
    if (Object.keys(set).length) { await tx.update(users).set(set).where(eq(users.id, userId)); await voidBills(tx, userId) }
  })
}
