import { sql } from 'drizzle-orm'
import { bigint, boolean, check, doublePrecision, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { OrderStatus } from '@/domain/lifecycle'
import type { StepUpReason } from '@/domain/policy'
import type { AppliedOffer } from '@/domain/offers'
import type { City, Diet, Kitchen } from '@/domain/types'

const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })
const none = sql`'{}'::text[]`
/** `by` is the friend who added the dish through a group link. `id` is a hash of a secret only their browser holds, so one friend cannot pass for another. */
export interface CartItem { dishId: string; qty: number; by?: { id?: string; name: string; diet: Diet; allergens: string[] } }
export interface OrderLine { dishId: string; name: string; qty: number; unitPrice: number; by?: string }
export interface OrderSnapshot { restaurantId: string; restaurantName: string; lines: OrderLine[]; subtotal: number; offer: AppliedOffer | null; total: number; address: string; lat: number; lng: number; prepMinutes: number; travelMinutes: number; /** The rider speed this bill was timed with. Null means the steady pace of a test user. */ kmph?: number | null }
/** Somewhere this person has had food sent. They typed the address and set the pin themselves. */
export interface Place { address: string; city: City; lat: number; lng: number; recipient: string | null }

/** `pinned` is true once the person has shared a location or picked one on their own. `recipient` is set when the food is for someone else. `referralCode` is made when it is first shown. */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(), email: text('email').unique(), name: text('name').notNull(), passwordHash: text('password_hash'), googleId: text('google_id').unique(),
  diet: text('diet').$type<Diet>().notNull(), allergens: text('allergens').array().notNull().default(none), city: text('city').$type<City>().notNull(),
  address: text('address').notNull(), lat: doublePrecision('lat').notNull(), lng: doublePrecision('lng').notNull(), budget: integer('budget'), kitchen: text('kitchen').$type<Kitchen>().notNull().default('any'),
  loved: text('loved').array().notNull().default(none), disliked: text('disliked').array().notNull().default(none),
  pinned: boolean('pinned').notNull().default(false), recipient: text('recipient'), places: jsonb('places').$type<Place[]>().notNull().default([]), referralCode: text('referral_code').unique(),
  /** Orders from the website's own chat need the passkey too. */
  passkeyAlways: boolean('passkey_always').notNull().default(false), isEval: boolean('is_eval').notNull().default(false), createdAt: at('created_at').notNull().defaultNow(),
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
/** One app that a person connected by signing in through the browser. Deleting it ends every token made from it. */
export const oauthGrants = pgTable('oauth_grants', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), clientId: text('client_id').notNull(), clientName: text('client_name').notNull(), clientHost: text('client_host').notNull(),
  createdAt: at('created_at').notNull().defaultNow(), lastUsedAt: at('last_used_at'), expiresAt: at('expires_at').notNull(),
}, t => [index('oauth_grants_user').on(t.userId), unique('oauth_grants_owner').on(t.id, t.userId)])
/**
 * Only the SHA-256 of a token is stored, so a leaked table cannot be used to log in. A group link is tied to one cart.
 * A browser login is tied to `deviceKey`, the public half of a key that never leaves that browser, so a copied cookie opens nothing.
 */
export const tokens = pgTable('tokens', {
  hash: text('hash').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'session' | 'mcp' | 'eval' | 'group' | 'oauth'>().notNull(), cartId: uuid('cart_id').references(() => carts.id, { onDelete: 'cascade' }), expiresAt: at('expires_at').notNull(), createdAt: at('created_at').notNull().defaultNow(),
  deviceKey: text('device_key'), label: text('label'), lastUsedAt: at('last_used_at'), grantId: uuid('grant_id'), refreshHash: text('refresh_hash'),
}, t => [index('tokens_user').on(t.userId), index('tokens_cart').on(t.cartId).where(sql`${t.cartId} is not null`), index('tokens_grant').on(t.grantId).where(sql`${t.grantId} is not null`), foreignKey({ name: 'tokens_grant_owner', columns: [t.grantId, t.userId], foreignColumns: [oauthGrants.id, oauthGrants.userId] }).onDelete('cascade'), check('grant_matches_kind', sql`(${t.kind} = 'oauth') = (${t.grantId} is not null)`)])
/** One visit from an app that asks to be connected. It waits here until the person has signed in and decided. */
export const oauthRequests = pgTable('oauth_requests', {
  idHash: text('id_hash').primaryKey(), clientId: text('client_id').notNull(), clientName: text('client_name').notNull(), clientHost: text('client_host').notNull(),
  redirectUri: text('redirect_uri').notNull(), state: text('state'), codeChallenge: text('code_challenge').notNull(), expiresAt: at('expires_at').notNull(), decidedAt: at('decided_at'),
}, t => [index('oauth_requests_expires').on(t.expiresAt)])
/** A one-time code, good for five minutes. Used ones are kept for a day, so a second use is noticed. */
export const oauthCodes = pgTable('oauth_codes', {
  hash: text('hash').primaryKey(), grantId: uuid('grant_id').notNull().references(() => oauthGrants.id, { onDelete: 'cascade' }), clientId: text('client_id').notNull(), redirectUri: text('redirect_uri').notNull(), codeChallenge: text('code_challenge').notNull(),
  expiresAt: at('expires_at').notNull(), usedAt: at('used_at'),
}, t => [index('oauth_codes_grant').on(t.grantId), index('oauth_codes_expires').on(t.expiresAt)])
/** Refresh tokens live in a table of their own, so no other lookup can take one for a login. */
export const oauthRefresh = pgTable('oauth_refresh', {
  hash: text('hash').primaryKey(), grantId: uuid('grant_id').notNull().references(() => oauthGrants.id, { onDelete: 'cascade' }), parentHash: text('parent_hash'), rotatedAt: at('rotated_at'), discardedAt: at('discarded_at'),
  createdAt: at('created_at').notNull().defaultNow(), expiresAt: at('expires_at').notNull(),
}, t => [index('oauth_refresh_grant').on(t.grantId), index('oauth_refresh_parent').on(t.parentHash), index('oauth_refresh_expires').on(t.expiresAt)])
/** A change to someone's profile that an app asked for and only the person can allow. `before` must still be true when they do. */
export const changes = pgTable('changes', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), before: jsonb('before').$type<Partial<ProfileChange>>().notNull(), after: jsonb('after').$type<Partial<ProfileChange>>().notNull(),
  createdAt: at('created_at').notNull().defaultNow(), expiresAt: at('expires_at').notNull(), decidedAt: at('decided_at'), approved: boolean('approved'), tightened: jsonb('tightened').$type<Tightened>(),
}, t => [index('changes_user').on(t.userId, t.createdAt), uniqueIndex('changes_open').on(t.userId).where(sql`${t.decidedAt} is null`)])
/** What a waiting change already made stricter in a cart, each as [before, since], so that the answer can take it back. */
export interface Tightened { cart: string; allergens: string[]; diet?: [Diet | null, Diet]; kitchen?: [Kitchen | null, Kitchen] }
/** `marks` names dishes to like, to dislike or, with null, to forget. */
export interface ProfileChange { name: string; diet: Diet; allergens: string[]; kitchen: Kitchen; budget: number | null; city: City; address: string; recipient: string | null; marks: Record<string, 'loved' | 'disliked' | null> }

/** A `private` order was placed incognito. It is kept as a record, but it appears only in the incognito chat that placed it. One that an app placed has no `cartId` and appears nowhere, only its exact id finds it. */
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
/** Who invited whom. The friend is the key, so a person can be invited once in their life. `settledAt` is set when the coupon was given or can never be. */
export const referrals = pgTable('referrals', {
  friendId: uuid('friend_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }), referrerId: uuid('referrer_id').notNull().references(() => users.id, { onDelete: 'cascade' }), createdAt: at('created_at').notNull().defaultNow(), settledAt: at('settled_at'),
}, t => [index('referrals_referrer').on(t.referrerId).where(sql`${t.settledAt} is null`), check('not_yourself', sql`${t.friendId} <> ${t.referrerId}`)])
/** `source` names the invited mailbox as a hash and is unique, so deleting an account and joining again earns nothing. */
export const coupons = pgTable('coupons', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), amount: integer('amount').notNull(), source: text('source').notNull().unique(),
  createdAt: at('created_at').notNull().defaultNow(), expiresAt: at('expires_at').notNull(), usedAt: at('used_at'), orderId: text('order_id').references(() => orders.id, { onDelete: 'set null' }),
}, t => [index('coupons_user').on(t.userId, t.expiresAt), index('coupons_order').on(t.orderId).where(sql`${t.orderId} is not null`), check('amount_positive', sql`${t.amount} > 0`)])
export const confirmations = pgTable('confirmations', {
  id: text('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }), cartVersion: integer('cart_version').notNull(),
  snapshot: jsonb('snapshot').$type<OrderSnapshot>().notNull(), reasons: text('reasons').array().$type<StepUpReason[]>().notNull().default(none), step: integer('step').notNull().default(1), private: boolean('private').notNull().default(false),
  expiresAt: at('expires_at').notNull(), usedAt: at('used_at'), orderId: text('order_id').references(() => orders.id, { onDelete: 'cascade' }),
}, t => [index('confirmations_user').on(t.userId), index('confirmations_cart').on(t.cartId), index('confirmations_order').on(t.orderId).where(sql`${t.orderId} is not null`)])
/**
 * An order or a cancellation that a connected app asked for and only the person can allow, on our own page. `way` is the app's connection.
 * `approved` is null while the question is open, and also when it ended without an answer.
 */
export const approvals = pgTable('approvals', {
  id: uuid('id').primaryKey().defaultRandom(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), way: text('way').notNull(), app: text('app').notNull(), action: text('action').$type<'place' | 'cancel'>().notNull(),
  confirmationId: text('confirmation_id').references(() => confirmations.id, { onDelete: 'cascade' }), orderId: text('order_id').references(() => orders.id, { onDelete: 'cascade' }),
  createdAt: at('created_at').notNull().defaultNow(), expiresAt: at('expires_at').notNull(), decidedAt: at('decided_at'), approved: boolean('approved'),
}, t => [
  index('approvals_user').on(t.userId, t.createdAt), uniqueIndex('approvals_open').on(t.userId).where(sql`${t.decidedAt} is null`), index('approvals_confirmation').on(t.confirmationId).where(sql`${t.confirmationId} is not null`), index('approvals_order').on(t.orderId).where(sql`${t.orderId} is not null`),
  check('approval_names_one', sql`(${t.action} = 'place' and ${t.confirmationId} is not null and ${t.orderId} is null) or (${t.action} = 'cancel' and ${t.orderId} is not null and ${t.confirmationId} is null)`),
])
/**
 * The public half of a passkey. The other half stays in the person's phone, computer or password manager, and is used only after a fingerprint, a face or a PIN.
 * `removeAt` is set when someone asks to remove it without using it. Until then the owner can stop that.
 */
export const passkeys = pgTable('passkeys', {
  id: text('id').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), publicKey: text('public_key').notNull(), counter: bigint('counter', { mode: 'number' }).notNull().default(0),
  label: text('label').notNull(), createdAt: at('created_at').notNull().defaultNow(), lastUsedAt: at('last_used_at'), removeAt: at('remove_at'),
}, t => [index('passkeys_user').on(t.userId)])
/** A random text that a passkey signs once, for a change to the passkeys themselves. */
export const passkeyChallenges = pgTable('passkey_challenges', { hash: text('hash').primaryKey(), userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }), expiresAt: at('expires_at').notNull() }, t => [index('passkey_challenges_user').on(t.userId), index('passkey_challenges_expires').on(t.expiresAt)])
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
