import { and, eq, gt, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { normaliseAllergens } from '@/domain/allergens'
import { getDish } from '@/domain/catalog'
import { stricter, stricterKitchen } from '@/domain/policy'
import { CITIES, DIETS, KITCHENS } from '@/domain/types'
import { SITE } from '@/site'
import { setTaste } from './account'
import { deliverTo, placeInput, placeOf, voidBills, type User } from './auth'
import { atomic, type Db } from './db/client'
import { changes, users, type ProfileChange } from './db/schema'
import { AppError } from './errors'
import { spend } from './limits'

/**
 * How an agent changes someone's settings. What makes an order safer happens at once. What loosens a rule, or sends food somewhere new, waits until the
 * person sees the old and new value on our own page and says yes there. An agent can be tricked, and it can claim a yes that nobody gave.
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

const LINES = ['diet', 'allergens', 'kitchen', 'budget', 'address'] as const
export type Line = (typeof LINES)[number]
type Patch = Partial<ProfileChange>
const pick = (u: ProfileChange, line: Line): Patch => (line === 'address' ? { address: u.address, city: u.city, recipient: u.recipient } : { [line]: u[line] })
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const linesIn = (p: Patch) => LINES.filter(l => l in p)
export interface Waiting { id: string; expires_at: string; lines: { line: Line; before: Patch; after: Patch }[] }
export const toWaiting = (c: Pick<typeof changes.$inferSelect, 'id' | 'before' | 'after' | 'expiresAt'>): Waiting => ({ id: c.id, expires_at: c.expiresAt.toISOString(), lines: linesIn(c.after).map(line => ({ line, before: pick(c.before as ProfileChange, line), after: pick(c.after as ProfileChange, line) })) })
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

export async function askForChange(db: Db, userId: string, a: ChangeInput, now = new Date()) {
  await spend(db, 'change', userId, now.getTime())
  const result = await atomic(db, async tx => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('no key update')
    if (!u) throw new AppError('UNAUTHORISED', 'Please log in.')
    const set: Partial<typeof users.$inferInsert> = {}, ask: Patch = {}
    if (a.name && a.name !== u.name) set.name = a.name
    if (a.diet && a.diet !== u.diet) (stricter(u.diet, a.diet) === a.diet ? (set.diet = a.diet) : (ask.diet = a.diet))
    if (a.kitchen && a.kitchen !== u.kitchen) (stricterKitchen(u.kitchen, a.kitchen) === a.kitchen ? (set.kitchen = a.kitchen) : (ask.kitchen = a.kitchen))
    if (a.budget !== undefined && a.budget !== u.budget) (a.budget !== null && (u.budget === null || a.budget < u.budget) ? (set.budget = a.budget) : (ask.budget = a.budget))
    const more = normaliseAllergens([...u.allergens, ...(a.add_allergies ?? [])]), gone = new Set(normaliseAllergens(a.remove_allergies ?? [])), fewer = more.filter(x => !gone.has(x))
    if (more.length > 30) throw new AppError('QUANTITY_LIMIT', 'That is more allergies than one profile can hold.')
    if (!same(more, [...u.allergens].sort())) set.allergens = more
    if (fewer.length < more.length) ask.allergens = fewer
    if (a.saved_place) { const p = u.places[a.saved_place - 1]; if (!p) throw new AppError('NOT_FOUND', `There is no saved place number ${a.saved_place}.`); Object.assign(set, deliverTo(u, p)) }
    if (a.address) { const p = { address: a.address.address, city: a.address.city ?? u.city, recipient: a.address.recipient || null }; if (!same(p, pick({ ...u, ...set } as User, 'address'))) Object.assign(ask, p) }
    const next = { ...u, ...set } as User
    if (Object.keys(set).length) { await tx.update(users).set(set).where(eq(users.id, userId)); await voidBills(tx, userId) }
    const [was] = await tx.select().from(changes).where(open(userId, now))
    // Asking twice adds to one question. It gets a new id, so nobody can say yes to something they have not seen.
    const after = { ...was?.after, ...ask } as Patch
    for (const l of linesIn(after)) if (same(pick(after as ProfileChange, l), pick(next, l))) for (const k of Object.keys(pick(next, l))) delete after[k as keyof Patch]
    let waiting: Waiting | null = was ? toWaiting(was) : null
    if (Object.keys(ask).length || (was && Object.keys(set).length)) {
      await tx.update(changes).set({ decidedAt: now, approved: false }).where(and(eq(changes.userId, userId), isNull(changes.decidedAt)))
      const lines = linesIn(after)
      waiting = lines.length ? toWaiting((await tx.insert(changes).values({ userId, before: Object.assign({}, ...lines.map(l => pick(next, l))), after, createdAt: now, expiresAt: new Date(now.getTime() + CHANGE_MS) }).returning())[0]!) : null
    }
    return { user: next, changed: Object.keys(set).filter(k => !['places', 'pinned', 'lat', 'lng'].includes(k)), waiting }
  })
  for (const [list, verdict] of [[a.like_dishes, 'loved'], [a.dislike_dishes, 'disliked'], [a.forget_dishes, null]] as const) for (const dish_id of list ?? []) {
    Object.assign(result.user, await setTaste(db, result.user, { dish_id, verdict })); result.changed.push(verdict ?? 'forgotten')
  }
  return { ...result, changed: [...new Set(result.changed)] }
}
export const approveAt = (id: string) => `${SITE}/genie?change=${id}`

export const decisionInput = z.object({ allow: z.array(z.enum(LINES)).max(LINES.length), place: placeInput.optional() })
/** The person's own answer, from their own login. It counts once, and only while the old values on the page are still true. */
export async function decideChange(db: Db, userId: string, id: string, { allow, place }: z.infer<typeof decisionInput>, now = new Date()): Promise<void> {
  await atomic(db, async tx => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('no key update')
    const [c] = u ? await tx.update(changes).set({ decidedAt: now, approved: allow.length > 0 }).where(and(eq(changes.id, id), open(userId, now))).returning() : []
    if (!u || !c) throw new AppError('NOT_FOUND', 'This request has ended or changed. Ask your app to send it again.')
    const set: Partial<typeof users.$inferInsert> = {}
    for (const line of new Set(allow)) {
      if (!linesIn(c.after).includes(line)) throw new AppError('INVALID_INPUT', 'That was not part of this request.')
      if (!same(pick(u, line), pick(c.before as ProfileChange, line))) throw new AppError('CONFLICT', 'Your profile changed in the meantime. Ask your app to send it again.')
      if (line !== 'address') { Object.assign(set, pick(c.after as ProfileChange, line)); continue }
      if (!place) throw new AppError('ADDRESS_NEEDED', 'Share the location of this address first.')
      Object.assign(set, deliverTo(u, placeOf(place)))
    }
    if (Object.keys(set).length) { await tx.update(users).set(set).where(eq(users.id, userId)); await voidBills(tx, userId) }
  })
}
