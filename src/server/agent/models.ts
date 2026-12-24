import { createGoogle } from '@ai-sdk/google'
import type { LanguageModel } from 'ai'
import { log } from '../log'

export interface ModelSpec { id: string; model: LanguageModel; thinking?: 'minimal' | 'low' }
/** Fastest first. A model that is overloaded or out of quota is skipped and the next one takes over. */
const CHAIN = (process.env.GENIE_MODELS ?? 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash,gemini-4-hydrogen').split(',').map(s => s.trim())
/** Paid list price in USD per million tokens (input, output), read from Google's pricing page on 2026-12-24. Used only to report what a turn would cost. */
export const PRICE: Record<string, [number, number]> = { 'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-3.1-flash-lite': [0.25, 1.5], 'gemini-3.8-flash': [0.75, 3.75], 'gemini-4-hydrogen': [1.5, 7.5] }
const google = createGoogle({ apiKey: () => process.env.GEMINI_API_KEY ?? '' })
export const defaultModels = (): ModelSpec[] => CHAIN.map(id => ({ id, model: google(id), thinking: id.includes('lite') ? 'minimal' : 'low' }))

const downUntil = new Map<string, number>()
export const isDown = (id: string) => (downUntil.get(id) ?? 0) > Date.now()
export function markDown(id: string, error: unknown) {
  const text = String((error as Error)?.message ?? error) + JSON.stringify((error as { responseBody?: unknown })?.responseBody ?? '')
  const refused = /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(text), ms = refused ? 300_000 : /per ?day|PerDay/i.test(text) ? 3_600_000 : /429|quota|rate/i.test(text) ? 45_000 : 15_000
  downUntil.set(id, Date.now() + ms)
  log(refused ? 'error' : 'warn', refused ? 'AI key refused' : 'model skipped', { model: id, seconds: ms / 1000, why: text.slice(0, 160) })
}

let checked: { at: number; ai: Promise<string> } | undefined
/** Asks Google whether the key works. Listing models costs nothing, and the answer is kept for a minute. */
export function aiHealth(): Promise<string> {
  if (!checked || Date.now() - checked.at > 60_000) checked = { at: Date.now(), ai: process.env.GEMINI_API_KEY ? fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY }, signal: AbortSignal.timeout(4000) }).then(r => (r.ok ? 'ok' : r.status === 429 || r.status >= 500 ? 'busy' : 'key refused'), () => 'no answer') : Promise.resolve('no key') }
  return checked.ai
}
