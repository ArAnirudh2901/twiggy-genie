import { afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import type { GenieEvent } from '@/domain/events'
import { encodeWav, RATE } from '@/domain/wav'
import { aiHealth, defaultEars, defaultModels, isDown, markDown } from '@/server/agent/models'
import { runTurn } from '@/server/agent/turn'
import { transcribe } from '@/server/agent/voice'
import { authenticate, createEvalUser, evalProfile } from '@/server/auth'
import { openChat } from '@/server/chats'
import type { Db } from '@/server/db/client'
import { openTestDb } from './db'

let db: Db, hour = 0
const realFetch = globalThis.fetch, before = { gemini: process.env.GEMINI_API_KEY, groq: process.env.GROQ_API_KEY }
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
beforeEach(() => { process.env.GEMINI_API_KEY = 'test-google'; process.env.GROQ_API_KEY = 'test-groq'; setSystemTime(new Date(Date.now() + ++hour * 7_200_000)) })
afterEach(() => { globalThis.fetch = realFetch; setSystemTime(); for (const [k, v] of [['GEMINI_API_KEY', before.gemini], ['GROQ_API_KEY', before.groq]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v })

const json = (body: object, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const refused = () => json({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400)
const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'openai/gpt-oss-120b', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const sse = (...parts: string[]) => new Response(parts.join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
type Call = { host: string; path: string; body: any; auth: string | null }
function network(google: () => Response, groq: (n: number) => Response) {
  const calls: Call[] = []
  globalThis.fetch = (async (input: any, init: any) => {
    const url = new URL(String(input?.url ?? input)), headers = new Headers(init?.headers ?? input?.headers), body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body
    calls.push({ host: url.host, path: url.pathname, body, auth: headers.get('authorization') ?? headers.get('x-goog-api-key') })
    return url.host === 'api.groq.com' ? groq(calls.filter(c => c.host === url.host).length) : google()
  }) as typeof fetch
  return { calls, of: (host: string) => calls.filter(c => c.host.includes(host)) }
}
const answers = (kind: string, a = {}) => sse(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'r1', type: 'function', function: { name: 'reply', arguments: JSON.stringify({ kind, ...a }) } }] }), chunk({}, 'tool_calls'))
const profile = evalProfile.parse({ diet: 'nonveg', allergens: [], city: 'Bengaluru' })
async function ask(text: string) {
  const { token, userId } = await createEvalUser(db, profile), conversationId = await openChat(db, userId), ev: GenieEvent[] = []
  for await (const e of runTurn({ db, token, session: (await authenticate(db, token))!, conversationId }, { text })) ev.push(e)
  let said = ''; for (const e of ev) if (e.type === 'text') said += e.delta;
  return { ev, said: said.trim(), stats: (ev.at(-1) as any).stats }
}
const loud = encodeWav(new Float32Array(RATE).map((_, i) => Math.sin(i / 8) * (i > RATE * .2 && i < RATE * .8 ? .5 : .001)))

describe('backup AI', () => {
  test('a refused Google key is asked once, and the other company answers the same message', async () => {
    const net = network(refused, () => answers('ask'))
    const r = await ask('get me food that matches my mood today')
    expect(r.said).toContain('in the mood for'); expect(r.stats.model).toBe('openai/gpt-oss-120b'); expect(net.of('google').length).toBe(1); expect(net.of('groq')[0]!.auth).toBe('Bearer test-groq')
    const again = await ask('get me food that matches my mood today'); expect(again.said).toContain('in the mood for'); expect(net.of('google').length).toBe(1)
  })
  test('the backup gets the same few tools and rules, and its tool calls go through the same checks', async () => {
    const net = network(refused, n => (n === 1 ? sse(chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'place_order', arguments: '{"confirmation_id":"x"}' } }] }), chunk({}, 'tool_calls')) : answers('ask')))
    const r = await ask('get me food that matches my mood today'), sent = net.of('groq')[0]!.body
    expect(sent.tools.map((t: any) => t.function.name).sort()).toEqual(['add_to_cart', 'get_menu', 'reply', 'search_restaurants', 'track_order']); expect(sent.tool_choice).toBe('required'); expect(sent.reasoning_effort).toBe('low'); expect(JSON.stringify(sent.messages[0])).toContain('You are Genie')
    expect(r.ev.some(e => e.type === 'tool' && e.name === 'place_order' && e.state === 'refused')).toBe(true); expect(r.ev.some(e => e.type === 'order')).toBe(false)
  })
  test('nothing sent to either company holds a name, email or address', async () => {
    const net = network(refused, () => answers('ask'))
    await ask('get me food that matches my mood today'); const all = JSON.stringify(net.calls.map(c => c.body)); for (const secret of ['Test user', 'city centre', 'twg_', '12.97']) expect(all).not.toContain(secret)
  })
  test('with both companies down, search still answers and nothing is asked twice', async () => {
    const net = network(refused, () => json({ error: { message: 'Invalid API Key', code: 'invalid_api_key' } }, 401)), r = await ask('paneer from anywhere please')
    expect(r.ev.some(e => e.type === 'options')).toBe(true); expect(net.of('groq').length).toBe(1); const n = net.calls.length; await ask('paneer from anywhere please'); expect(net.calls.length).toBe(n)
  })
  test('a busy model is skipped alone, for as long as the company asks', () => {
    markDown('openai/gpt-oss-120b', { message: 'rate', statusCode: 429, responseHeaders: { 'retry-after': '120' } }); expect(isDown('openai/gpt-oss-120b')).toBe(true); expect(isDown('whisper-large-v3')).toBe(false); expect(isDown('gemini-3.8-flash')).toBe(false)
    const now = Date.now(); setSystemTime(new Date(now + 119_000)); expect(isDown('openai/gpt-oss-120b')).toBe(true); setSystemTime(new Date(now + 121_000)); expect(isDown('openai/gpt-oss-120b')).toBe(false)
  })
  test('a company without a key is left out', () => {
    delete process.env.GROQ_API_KEY; expect(defaultModels().every(m => m.id.startsWith('gemini'))).toBe(true); process.env.GROQ_API_KEY = 'x'; process.env.GEMINI_API_KEY = ''; expect(defaultModels().map(m => m.id)).toEqual(['openai/gpt-oss-120b']); expect(defaultEars().map(m => m.id)).toEqual(['whisper-large-v3'])
  })
  test('speech is written down by the other company when Google refuses', async () => {
    const net = network(refused, () => json({ task: 'transcribe', language: 'Hindi', duration: 1, text: ' दो मसाला डोसा ', x_groq: { id: 'r' } }))
    expect(await transcribe(loud)).toBe('दो मसाला डोसा'); expect(net.of('google').length).toBe(1); expect(net.of('groq')[0]!.path).toEndWith('/audio/transcriptions')
  })
  test('health is ok while one company answers, and names both', async () => {
    network(refused, () => json({ data: [] })); expect(await aiHealth()).toEqual({ ai: 'ok', providers: { google: 'key refused', groq: 'ok' } })
    setSystemTime(new Date(Date.now() + 61_000)); network(refused, () => json({}, 401)); expect((await aiHealth()).ai).toBe('key refused')
  })
})
describe('one person cannot switch the AI off for others', () => {
  const failed = () => json({ error: { message: 'Tool choice is required, but model did not call a tool', type: 'invalid_request_error', code: 'tool_use_failed', failed_generation: 'a poem' } }, 400)
  const blocked = () => sse(`data: ${JSON.stringify({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } })}\n\n`)
  test('a forced tool call that failed, or a message the company blocked, does not mark the model as down', async () => {
    const net = network(blocked, failed), r = await ask('get me food that matches my mood today'); expect(r.said).not.toContain('poem'); expect(r.said.length).toBeGreaterThan(5)
    for (const m of defaultModels()) expect([m.id, isDown(m.id)]).toEqual([m.id, false]); expect(net.calls.length).toBeLessThanOrEqual(defaultModels().length)
    network(refused, () => answers('ask')); expect((await ask('get me food that matches my mood today')).said).toContain('in the mood for')
  })
  test('a model that only writes text is asked once, and its text is dropped', async () => {
    const net = network(refused, () => sse(chunk({ role: 'assistant', content: 'Roses are red, ' }), chunk({ content: 'violets are blue.' }), chunk({}, 'stop'))), r = await ask('get me food that matches my mood today')
    expect(net.of('groq').length).toBe(1); expect(r.said).toContain('I only handle food orders'); expect(JSON.stringify(r.ev)).not.toContain('Roses'); expect(isDown('openai/gpt-oss-120b')).toBe(false)
  })
  test('a real outage still does', async () => { network(() => json({ error: { code: 503, message: 'overloaded' } }, 503), failed); await ask('get me food that matches my mood today'); expect(isDown(defaultModels()[0]!.id)).toBe(true) })
})
