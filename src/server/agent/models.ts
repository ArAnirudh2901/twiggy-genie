import { createGoogle } from '@ai-sdk/google'
import { createGroq } from '@ai-sdk/groq'
import type { generateText, LanguageModel, TranscriptionModel } from 'ai'
import { log } from '../log'

type ProviderOptions = Parameters<typeof generateText>[0]['providerOptions']
/** `room` is the most tokens one answer may use. A model that thinks out loud needs more of them for the same sentence. */
export interface ModelSpec { id: string; model: LanguageModel; options?: ProviderOptions; room?: number }
/** A model that only writes down speech. */
export interface EarSpec { id: string; ear: TranscriptionModel }
/** Fastest first. A model that is overloaded or out of quota is skipped and the next one takes over. The last ones belong to another company, so one refused key cannot stop Genie. */
const list = (value: string | undefined, fallback: string) => (value || fallback).split(',').map(s => s.trim()).filter(Boolean)
const GOOGLE = list(process.env.GENIE_MODELS, 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.8-flash,gemini-4-hydrogen'), GROQ = list(process.env.GENIE_BACKUP_MODELS, 'openai/gpt-oss-120b'), EARS = ['whisper-large-v3']
/** Paid list price in USD per million tokens (input, output), read from Google's pricing page on 2026-12-24. Used only to report what a turn would cost. */
export const PRICE: Record<string, [number, number]> = { 'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-3.1-flash-lite': [0.25, 1.5], 'gemini-3.8-flash': [0.75, 3.75], 'gemini-4-hydrogen': [1.5, 7.5] }

type Provider = 'google' | 'groq'
const KEY: Record<Provider, () => string | undefined> = { google: () => process.env.GEMINI_API_KEY?.trim(), groq: () => process.env.GROQ_API_KEY?.trim() }
const google = createGoogle({ apiKey: () => KEY.google() ?? '' })
let groq: { key?: string; api: ReturnType<typeof createGroq> } | undefined
const backup = () => { const key = KEY.groq(); if (!groq || groq.key !== key) groq = { key, api: createGroq({ apiKey: key }) }; return groq.api }
const googleModels = (): ModelSpec[] => (KEY.google() ? GOOGLE.map(id => ({ id, model: google(id), options: { google: { thinkingConfig: { thinkingLevel: id.includes('lite') ? 'minimal' : 'low' } } } })) : [])
export const defaultModels = (): ModelSpec[] => [...googleModels(), ...(KEY.groq() ? GROQ.map(id => ({ id, model: backup()(id), room: 1200, options: { groq: { reasoningEffort: 'low' } } })) : [])]
export const defaultEars = (): (ModelSpec | EarSpec)[] => [...googleModels().slice(0, 3), ...(KEY.groq() ? EARS.map(id => ({ id, ear: backup().transcription(id) })) : [])]

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE
const providerOf = (id: string): Provider | null => (id.startsWith('gemini') ? 'google' : GROQ.includes(id) || EARS.includes(id) ? 'groq' : null)
const downUntil = new Map<string, number>()
/** Counted per key, so a new key starts clean instead of waiting for the old one's refusal to pass. */
const slot = (name: string) => { const p = name in KEY ? (name as Provider) : providerOf(name); return p ? `${name} ${KEY[p]()}` : name }
const until = (name: string | null) => (name && downUntil.get(slot(name))) || 0
export const isDown = (id: string) => Math.max(until(id), until(providerOf(id))) > Date.now()
/** Skips a model for a while. A refused key counts for every model of that company, so nobody waits for the same refusal again. */
export function markDown(id: string, error: unknown) {
  const e = error as { message?: string; statusCode?: number; responseBody?: unknown; responseHeaders?: Record<string, string> } | undefined, text = String(e?.message ?? error) + JSON.stringify(e?.responseBody ?? '')
  const refused = e?.statusCode === 401 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED|invalid[ _]api[ _]key/i.test(text), gone = e?.statusCode === 404 || /model_not_found|decommissioned/i.test(text)
  const asked = Number(e?.responseHeaders?.['retry-after']), ms = refused ? 5 * MINUTE : gone || /per ?day|PerDay/i.test(text) ? HOUR : asked > 0 ? Math.min(asked * SECOND, HOUR) : /429|quota|rate/i.test(text) ? 45 * SECOND : 15 * SECOND
  downUntil.set(slot((refused && providerOf(id)) || id), Date.now() + ms)
  log(refused ? 'error' : 'warn', refused ? 'AI key refused' : 'model skipped', { model: id, seconds: Math.round(ms / SECOND), why: text.slice(0, 160) })
}

type Answer = 'ok' | 'busy' | 'key refused' | 'no key' | 'no answer'
const ask = (url: string, headers: Record<string, string>): Promise<Answer> => fetch(url, { headers, signal: AbortSignal.timeout(4000) }).then(r => (r.ok ? 'ok' : r.status === 429 || r.status >= 500 ? 'busy' : 'key refused'), () => 'no answer' as const)
const CHECK: Record<Provider, (key: string) => Promise<Answer>> = {
  google: key => ask('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': key }),
  groq: key => ask('https://api.groq.com/openai/v1/models', { authorization: `Bearer ${key}` }),
}
let checked: { at: number; ai: Promise<{ ai: Answer; providers: Record<Provider, Answer> }> } | undefined
/** Asks both companies whether their key works. Listing models costs nothing, and the answer is kept for a minute. `ai` is ok while at least one of them answers. */
export function aiHealth() {
  if (!checked || Date.now() - checked.at > MINUTE) checked = { at: Date.now(), ai: Promise.all((['google', 'groq'] as const).map(p => { const key = KEY[p](); return key ? CHECK[p](key) : ('no key' as const) })).then(([g, b]) => ({ ai: g === 'ok' || b === 'ok' ? 'ok' : g!, providers: { google: g!, groq: b! } })) }
  return checked.ai
}
