import type { CartView, OrderView } from '@/server/commerce'
import type { BundlePrice } from './offers'

export interface OptionCard { dish_id: string; name: string; price: number; restaurant: string; restaurant_id: string; veg_type: 'veg' | 'egg' | 'nonveg'; spice_level: number; eta_minutes: number; rating: number; allergens: string[]; bundle: BundlePrice | null }
export interface PreviewCard { cart: CartView; address: string; expires_at: string; ask: 1 | 2; note: string | null }
export interface TurnStats { ms: number; first_ms: number; llm_calls: number; model: string; tools: number; input_tokens: number; output_tokens: number }
export type GenieEvent =
  | { type: 'heard'; items: string[] }
  | { type: 'tool'; id: string; name: string; label: string; state: 'running' | 'ok' | 'refused'; note?: string; ms?: number }
  | { type: 'text'; delta: string } | { type: 'replace'; text: string } | { type: 'options'; dishes: OptionCard[] }
  /** This dish is from another kitchen, so it can go into an order of its own. */
  | { type: 'separate'; dish: OptionCard }
  | { type: 'cart'; cart: CartView }
  /** The page should ask where the food goes. */
  | { type: 'place' }
  /** The order waits for the passkey, or a change waits for Apply. The page shows it. */
  | { type: 'approve' } | { type: 'compare' }
  | { type: 'preview'; preview: PreviewCard } | { type: 'order'; order: OrderView; placed?: true } | { type: 'chips'; items: string[] } | { type: 'guard'; note: string } | { type: 'done'; stats: TurnStats }
