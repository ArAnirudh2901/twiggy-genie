import { sql } from 'drizzle-orm'
import { boolean, check, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { OrderStatus } from '@/domain/lifecycle'
import type { StepUpReason } from '@/domain/policy'
import type { AppliedOffer } from '@/domain/offers'
import type { City, Diet, Kitchen } from '@/domain/types'

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const none = sql`'{}'::text[]`
/** `by` is the friend who added the dish through a group link. `id` is a hash of a secret only their browser holds, so one friend cannot pass for another. */
export interface CartItem { dishId: string; qty: number; by?: { id?: string; name: string; diet: Diet; allergens: string[] } }
export interface OrderLine { dishId: string; name: string; qty: number; unitPrice: number; by?: string }
export interface OrderSnapshot { restaurantId: string; restaurantName: string; lines: OrderLine[]; subtotal: number; offer: AppliedOffer | null; total: number; address: string; lat: number; lng: number; prepMinutes: number; travelMinutes: number }

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(), email: text('email').unique(), name: text('name').notNull(), passwordHash: text('password_hash'), googleId: text('google_id').unique(),
  diet: text('diet').$type<Diet>().notNull(), allergens: text('allergens').array().notNull().default(none), city: text('city').$type<City>().notNull(),
  address: text('address').notNull(), lat: doublePrecision('lat').notNull(), lng: doublePrecision('lng').notNull(), budget: integer('budget'), kitchen: text('kitchen').$type<Kitchen>().notNull().default('any'),
  loved: text('loved').array().notNull().default(none), disliked: text('disliked').array().notNull().default(none),
  isEval: boolean('is_eval').notNull().default(false), createdAt: at('created_at').notNull().defaultNow(),
}, t => [check('diet_known', sql`${t.diet} in ('veg','jain','eggetarian','nonveg')`), check('budget_positive', sql`${t.budget} is null or ${t.budget} > 0`)])

/**
 * One cart per chat, so several orders can be built at once. `main` marks the one that MCP and REST clients use, and every person has exactly one.
 * `version` rises on every change and is what a confirmation id is bound to. `updatedAt` also moves when its chat is used.
 */
export const carts = pgTable('carts', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), main: boolean('main').notNull().default(false), incognito: boolean('incognito').notNull().default(false),
  restaurantId: text('restaurant_id'), items: jsonb('items').$type<CartItem[]>().notNull().default([]), version: integer('version').notNull().default(1),
  maxTotal: integer('max_total'), maxEta: integer('max_eta'), avoidAllergens: text('avoid_allergens').array().notNull().default(none), diet: text('diet').$type<Diet>(), kitchen: text('kitchen').$type<Kitchen>(),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, t => [index('carts_user').on(t.userId), uniqueIndex('carts_main').on(t.userId).where(sql`${t.main}`), index('carts_incognito').on(t.updatedAt).where(sql`${t.incognito}`)])
/** Only the SHA-256 of a token is stored, so a leaked table cannot be used to log in. A group link is tied to one cart. */
export const tokens = pgTable('tokens', {
  hash: text('hash').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'session' | 'mcp' | 'eval' | 'group'>().notNull(), cartId: uuid('cart_id').references(() => carts.id, { onDelete: 'cascade' }), expiresAt: at('expires_at').notNull(), createdAt: at('created_at').notNull().defaultNow(),
}, t => [index('tokens_user').on(t.userId), index('tokens_cart').on(t.cartId).where(sql`${t.cartId} is not null`)])

/** A `private` order was placed incognito. It is kept as a record, but it appears only in the chat that placed it. */
export const orders = pgTable('orders', {
  id: text('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), restaurantId: text('restaurant_id').notNull(),
  restaurantName: text('restaurant_name').notNull(), total: integer('total').notNull(), address: text('address').notNull(), etaMinutes: integer('eta_minutes').notNull(), placedAt: at('placed_at').notNull(),
  discount: integer('discount').notNull().default(0), offerCode: text('offer_code'), private: boolean('private').notNull().default(false), cartId: uuid('cart_id').references(() => carts.id, { onDelete: 'set null' }),
}, t => [index('orders_user_time').on(t.userId, t.placedAt), index('orders_cart').on(t.cartId, t.placedAt)])
export const orderItems = pgTable('order_items', {
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }), line: integer('line').notNull(), dishId: text('dish_id').notNull(),
  name: text('name').notNull(), qty: integer('qty').notNull(), unitPrice: integer('unit_price').notNull(), addedBy: text('added_by'),
}, t => [primaryKey({ columns: [t.orderId, t.line] }), check('qty_positive', sql`${t.qty} > 0`)])
export const orderEvents = pgTable('order_events', {
  orderId: text('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }), status: text('status').$type<OrderStatus>().notNull(), at: at('at').notNull(),
}, t => [primaryKey({ columns: [t.orderId, t.status] })])
export const confirmations = pgTable('confirmations', {
  id: text('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }), cartVersion: integer('cart_version').notNull(),
  snapshot: jsonb('snapshot').$type<OrderSnapshot>().notNull(), reasons: text('reasons').array().$type<StepUpReason[]>().notNull().default(none), step: integer('step').notNull().default(1),
  expiresAt: at('expires_at').notNull(), usedAt: at('used_at'), orderId: text('order_id').references(() => orders.id, { onDelete: 'cascade' }),
}, t => [index('confirmations_user').on(t.userId), index('confirmations_cart').on(t.cartId), index('confirmations_order').on(t.orderId).where(sql`${t.orderId} is not null`)])
/** One planned dinner per person and day. `skipped` holds the dishes they already turned down for that day. */
export const plans = pgTable('plans', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), day: text('day').notNull(), dishId: text('dish_id').notNull(), maxPrice: integer('max_price').notNull(), skipped: text('skipped').array().notNull().default(none),
}, t => [primaryKey({ columns: [t.userId, t.day] })])
/** `busyUntil` is held while Genie answers, so two messages cannot be worked on in one chat at once. It runs out by itself if a server dies. */
export const conversations = pgTable('conversations', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  cartId: uuid('cart_id').notNull().unique().references(() => carts.id, { onDelete: 'cascade' }), title: text('title'), busyUntil: at('busy_until'),
  state: jsonb('state').$type<Record<string, unknown>>().notNull().default({}), updatedAt: at('updated_at').notNull().defaultNow(),
}, t => [index('conversations_user').on(t.userId, t.updatedAt)])
export const traces = pgTable('traces', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }), promptVersion: text('prompt_version').notNull(), model: text('model').notNull(),
  outcome: text('outcome').notNull(), llmCalls: integer('llm_calls').notNull(), toolCalls: jsonb('tool_calls').$type<string[]>().notNull(), guards: jsonb('guards').$type<string[]>().notNull(),
  inputTokens: integer('input_tokens').notNull(), cachedTokens: integer('cached_tokens').notNull(), outputTokens: integer('output_tokens').notNull(),
  firstEventMs: integer('first_event_ms').notNull(), latencyMs: integer('latency_ms').notNull(), createdAt: at('created_at').notNull().defaultNow(),
}, t => [index('traces_time').on(t.createdAt), index('traces_user').on(t.userId).where(sql`${t.userId} is not null`)])
export const rateLimits = pgTable('rate_limits', { key: text('key').notNull(), window: integer('window').notNull(), count: integer('count').notNull(), expiresAt: at('expires_at').notNull().defaultNow() }, t => [primaryKey({ columns: [t.key, t.window] }), index('rate_limits_expires').on(t.expiresAt)])
