import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import { clipFor, clipName } from '@/domain/clips'
import recorded from '@/domain/clips.json'
import { pickVoice, plainSpeech } from '@/domain/speech'
import { fixedReplies } from '@/server/agent/say'
import { isPersonal, speak } from '@/server/agent/speak'
import { isDown } from '@/server/agent/models'
import { hush, play, samples, wake } from '@/ui/speaker'
import { lastReply } from '@/server/chats'
import { conversations } from '@/server/db/schema'
import type { Db } from '@/server/db/client'
import { call, person, type Person } from './browser'
import { openTestDb } from './db'

const sound = (n: number) => new Uint8Array([n, n]), all = async (s: ReadableStream<Uint8Array> | null) => (s ? [...new Uint8Array(await new Response(s as ReadableStream).arrayBuffer())] : null), still = new AbortController().signal

describe('text for a voice', () => {
  test('prices and counts are words a voice can read', () => expect(plainSpeech('2 × Dabeli (Large). ₹1,092, or ₹1.')).toBe('2 Dabeli Large . 1,092 rupees, or 1 rupee.'))
  test('a device reads with its own Indian English voice, never a Hindi or American one', () => {
    const v = (lang: string, localService = true) => ({ lang, localService }), online = v('en-IN', false), own = v('en_IN'), hi = v('hi-IN'), us = v('en-US')
    expect(pickVoice([us, hi, online, own])).toBe(own); expect(pickVoice([us, online])).toBe(online); expect(pickVoice([us, hi])).toBeUndefined()
  })
})

describe('recorded replies', () => {
  const replies = fixedReplies()
  test('every fixed reply is found, in both languages', () => { expect(replies.length).toBe(50); expect(new Set(replies.map(clipName)).size).toBe(50); expect(replies.some(r => /undefined|\[object|function/.test(r))).toBe(false) })
  test('the list, the files and the replies agree, so an edited reply never plays old words', () => {
    const files = readdirSync('public/voice').map(f => f.replace('.mp3', '')).sort(), now = new Set(replies.map(clipName))
    expect(files).toEqual([...recorded].sort()); expect(files.filter(f => !now.has(f))).toEqual([])
  })
  test('only an exact reply has a clip', () => { const known = replies.find(r => clipFor(r))!; expect(clipFor(` ${known} `)).toBe(`/voice/${clipName(known)}.mp3`); expect(clipFor(`${known}!`)).toBeNull(); expect(clipFor('')).toBeNull() })
})

describe('live speech', () => {
  const asked: string[] = []
  test('long or empty text is never sent', async () => { let calls = 0; const m = async function* () { calls++; yield sound(1) }; expect(await speak('', still, m)).toBeNull(); expect(await speak('a'.repeat(601), still, m)).toBeNull(); expect(calls).toBe(0); expect(await speak('a'.repeat(600), still, m)).not.toBeNull() })
  test('streams the first model that answers, with prices as words', async () => {
    const got = await speak('1 × Dabeli. ₹92.', still, async function* (m, text) { asked.push(`${m} ${text}`); yield sound(1); yield sound(2) })
    expect(await all(got)).toEqual([1, 1, 2, 2]); expect(asked).toEqual(['gemini-3.8-flash-lite-tts 1 Dabeli. 92 rupees.'])
  })
  test('a model that hangs or answers with nothing gives way, and then the browser reads', async () => {
    const t = performance.now(), hangs = speak('Hello', still, async function* (_m, _t, signal) { await new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stopped')))); yield sound(1) }, 40)
    expect(await hangs).toBeNull(); expect(performance.now() - t).toBeLessThan(1_000)
  })
  test('a used-up day is not asked again', async () => {
    let calls = 0; const full = async function* () { calls++; throw Object.assign(new Error('speech failed with 429'), { statusCode: 429, responseBody: 'GenerateRequestsPerDayPerProjectPerModel' }); yield sound(1) }
    const now = Date.now; try { Date.now = () => now() + 3_600_000; expect(await speak('Hello', still, full)).toBeNull(); expect(calls).toBe(2); expect(isDown('gemini-3.8-flash-tts')).toBe(true); expect(await speak('Hello', still, full)).toBeNull(); expect(calls).toBe(2) } finally { Date.now = now }
  })
  test('a reply with a name, an address or an email stays on the device', () => {
    const u = { name: 'Asha Rao', email: 'asha@test.dev', address: 'Flat 4, Lake Road', recipient: 'Meena', places: [{ address: '12 Hill View' }] }
    for (const t of ['Send it to flat 4, lake road?', 'Hello ASHA RAO', 'For Meena', 'To asha@test.dev', 'To 12 Hill View']) expect(isPersonal(t, u)).toBe(true)
    expect(isPersonal('1 × Dabeli from Tadka Cafe 73. ₹92. Shall I place it?', u)).toBe(false); expect(isPersonal('Hello', { ...u, name: '', recipient: null, places: [] })).toBe(false)
  })
  test('sound bytes become samples', () => expect([...samples(new Uint8Array([0, 0, 0, 128, 255, 127]))].map(x => Math.round(x * 100) / 100)).toEqual([0, -1, 1]))
})

describe('the speech route', () => {
  let db: Db, asha: Person, asked: { url: string; body: string }[] = []
  const key = process.env.GEMINI_API_KEY, real = globalThis.fetch, quiet = spyOn(console, 'warn').mockImplementation(() => {}), BILL = '1 × Dabeli from Tadka Cafe 73. ₹92. Shall I place it?'
  const line = (b: number[]) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: Buffer.from(b).toString('base64') } }] } }] })}\r\n\r\n`
  const say = (text: string, role = 'assistant') => db.update(conversations).set({ state: { history: [{ role: 'user', text: 'hi' }, { role, text }] } }).where(eq(conversations.id, asha.chat))
  const ask = (p: Person, chat = p.chat, shown = BILL) => call({ path: 'api/speak', method: 'POST', cookie: p.cookie, headers: { 'x-twiggy-chat': chat, 'x-twiggy-reply': clipName(shown) } })
  beforeAll(async () => {
    const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p; asha = await person('Asha'); process.env.GEMINI_API_KEY = 'speech-test'
    globalThis.fetch = (async (url: string, init: RequestInit) => { asked.push({ url: String(url), body: String(init.body) }); const all = line([1, 2, 3, 4]) + line([5, 6]); return new Response(new ReadableStream({ start(c) { for (const part of [all.slice(0, 40), all.slice(40, 130), all.slice(130)]) c.enqueue(new TextEncoder().encode(part)); c.close() } })) }) as unknown as typeof fetch
  })
  afterAll(() => { globalThis.fetch = real; quiet.mockRestore(); if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key })
  test("speaks the last reply of the person's own chat, and never stores the sound", async () => {
    await say(BILL); const r = await ask(asha)
    expect(r.status).toBe(200); expect(r.headers.get('content-type')).toBe('audio/l16;rate=24000'); expect(r.headers.get('cache-control')).toContain('no-store'); expect([...Buffer.from(r.text)]).toEqual([1, 2, 3, 4, 5, 6])
    expect(asked).toHaveLength(1); expect(asked[0]!.body).toContain('1 Dabeli from Tadka Cafe 73. 92 rupees. Shall I place it?'); expect(asked[0]!.url).not.toContain('speech-test')
  })
  test('says nothing for an older reply, for the words of the user, or when the reply holds their name or address', async () => {
    asked = []; expect((await ask(asha, asha.chat, 'Another reply')).status).toBe(204)
    await say(BILL, 'user'); expect((await ask(asha)).status).toBe(204)
    for (const text of ['Going to Asha Secret Lane 7.', 'Hello Asha.']) { await say(text); expect((await ask(asha, asha.chat, text)).status).toBe(204) }
    expect(asked).toHaveLength(0)
  })
  test("another person cannot hear it, even with the chat's id", async () => { asked = []; await say(BILL); const ravi = await person('Ravi'), r = await ask(ravi, asha.chat); expect(r.status).not.toBe(200); expect(r.text).not.toContain('Dabeli'); expect(asked).toHaveLength(0); expect(await lastReply(db, randomUUID(), asha.chat)).toBeNull() })
})

describe('the player', () => {
  const started: { at: number; data: number[] }[] = []; let stopped = 0, state = 'running'
  class Fake {
    currentTime = 0; destination = {}; get state() { return state } resume = async () => {}
    createBuffer = (_: number, n: number, rate: number) => { const data = new Float32Array(n); return { duration: n / rate, data, copyToChannel: (d: Float32Array) => data.set(d) } }
    createBufferSource = () => { const s = { buffer: null as any, connect() {}, onended: null, start: (at: number) => void started.push({ at, data: [...s.buffer.data].map((x: number) => Math.round(x * 32_768)) }), stop: () => void stopped++ }; return s }
    decodeAudioData = async () => ({ duration: 1, data: new Float32Array([.5]) })
  }
  const real = (globalThis as any).AudioContext, stream = (...parts: number[][]) => async () => new Response(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(new Uint8Array(p)); c.close() } }), { headers: { 'content-type': 'audio/l16;rate=24000' } })
  beforeAll(() => { (globalThis as any).AudioContext = Fake; wake() }); afterAll(() => { hush(); (globalThis as any).AudioContext = real })
  test('joins the pieces with no gap, also when a piece ends in the middle of a sample', async () => {
    started.length = 0; expect(await play(stream([1, 0, 2], [0, 3, 0]))).toBe(true)
    expect(started.map(s => s.data)).toEqual([[1], [2, 3]]); expect(started[1]!.at).toBeCloseTo(started[0]!.at + 1 / 24_000, 9)
  })
  test('plays a recorded reply', async () => { started.length = 0; expect(await play(async () => new Response(new Uint8Array(9), { headers: { 'content-type': 'audio/mpeg' } }))).toBe(true); expect(started).toHaveLength(1) })
  test('hands over to the device when there is no sound, no connection or no permission to play', async () => {
    started.length = 0; expect(await play(async () => new Response(null, { status: 204 }))).toBe(false); expect(await play(async () => { throw new Error('offline') })).toBe(false); expect(await play(stream())).toBe(false)
    state = 'suspended'; expect(await play(stream([1, 0]))).toBe(false); state = 'running'; expect(started).toHaveLength(0)
  })
  test('a new turn stops the old voice, and a late answer stays silent', async () => {
    await play(stream([1, 0])); stopped = 0; hush(); expect(stopped).toBe(1)
    started.length = 0; let answer!: (r: Response) => void; const late = play(() => new Promise(r => { answer = r })); hush(); answer(await stream([1, 0])()); expect(await late).toBe(true); expect(started).toHaveLength(0)
  })
})
