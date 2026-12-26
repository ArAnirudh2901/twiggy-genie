import type { CartView, OrderView } from '@/server/commerce'
import type { Invoice } from '@/server/invoice'
import type { BundlePrice } from './offers'

export interface OptionCard { dish_id: string; name: string; price: number; restaurant: string; restaurant_id: string; veg_type: 'veg' | 'egg' | 'nonveg'; spice_level: number; eta_minutes: number; rating: number; allergens: string[]; bundle: BundlePrice | null }
export interface PreviewCard { cart: CartView; address: string; expires_at: string; ask: 1 | 2; note: string | null }
export interface TurnStats { ms: number; first_ms: number; llm_calls: number; model: string; tools: number; input_tokens: number; output_tokens: number }
export interface MoreOrder { restaurant: string; price: number; items: { dish_id: string; name: string; quantity: number }[] }
export type GenieEvent =
  | { type: 'heard'; items: string[] }
  | { type: 'tool'; id: string; name: string; label: string; state: 'running' | 'ok' | 'refused'; note?: string; ms?: number }
  | { type: 'text'; delta: string } | { type: 'options'; dishes: OptionCard[] }
  | { type: 'separate'; dish: OptionCard }
  | { type: 'more'; orders: MoreOrder[] }
  | { type: 'cart'; cart: CartView }
  | { type: 'invoices'; invoices: Invoice[] }
  | { type: 'place' } | { type: 'login'; how: 'login' | 'signup' }
  | { type: 'approve' } | { type: 'compare' }
  | { type: 'preview'; preview: PreviewCard } | { type: 'order'; order: OrderView; placed?: true } | { type: 'chips'; items: string[] } | { type: 'guard'; note: string } | { type: 'done'; stats: TurnStats }
