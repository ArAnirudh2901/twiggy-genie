import { describe, expect, test } from 'bun:test'
import { MockLanguageModelV4 } from 'ai/test'
import { encodeWav, hasSpeech, RATE, wavSeconds } from '@/domain/wav'
import { defaultEars, isDown } from '@/server/agent/models'
import { transcribe } from '@/server/agent/voice'
import { heardNothing, micName, openMic, realMics } from '@/ui/mics'
import { listener } from '@/ui/recorder'

const sound = (seconds: number, loud: (t: number) => number) => encodeWav(new Float32Array(Math.round(seconds * RATE)).map((_, i) => Math.sin(i / 8) * loud(i / RATE)))
const wav = (seconds: number) => sound(seconds, t => (t > seconds * .2 && t < seconds * .8 ? .5 : .001))
let n = 0
const model = (reply: string | Error) => { const calls: any[] = []; return { calls, spec: { id: `voice-mock-${++n}`, model: new MockLanguageModelV4({ doGenerate: async (o: any) => { calls.push(o); if (reply instanceof Error) throw reply; return { content: [{ type: 'text', text: reply }], finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, warnings: [] } as any } }) } } }
const code = async (p: Promise<unknown>) => { try { await p; return 'no error' } catch (e) { return (e as { code?: string }).code ?? String(e) } }

describe('voice', () => {
  test('the WAV the browser writes is the WAV the server accepts', () => { expect(wavSeconds(wav(2))).toBe(2); for (const bad of [new Uint8Array(0), new Uint8Array(44), new TextEncoder().encode('RIFF this is not audio, it is a long enough text file'), wav(1).subarray(0, 900)]) expect(wavSeconds(bad)).toBeNull() })
  test('returns the words, and nothing for noise', async () => { expect(await transcribe(wav(1), [model('  kuch halka khana,\n250 ke andar ').spec])).toBe('kuch halka khana, 250 ke andar'); expect(await transcribe(wav(1), [model('NONE.').spec])).toBe('') })
  test('silence, steady noise and a click never reach a model, which would invent an order', async () => {
    const m = model('ek butter chicken aur 2 naan order kar do')
    for (const quiet of [sound(3, () => 0), sound(3, () => .002), sound(3, () => .1), sound(3, t => (t > 1 && t < 1.1 ? .6 : .001))]) { expect(hasSpeech(quiet)).toBe(false); expect(await transcribe(quiet, [m.spec])).toBe('') }
    expect(m.calls.length).toBe(0); expect(hasSpeech(sound(3, t => (t > 1 && t < 1.5 ? .05 : .004)))).toBe(true)
  })
  test('a quiet voice on a low microphone is still heard', () => {
    const l = listener(); for (let ms = 100; ms <= 2500; ms += 100) l.hear(ms > 500 ? .003 : .0005)
    expect(l.heard).toBe(true); expect(hasSpeech(sound(3, t => (t > 1 && t < 1.8 ? .0045 : .0007)))).toBe(true)
  })
  test('a model that fails is replaced by the next one', async () => { const bad = model(new Error('overloaded')), good = model('two masala dosa'); expect(await transcribe(wav(1), [bad.spec, good.spec])).toBe('two masala dosa'); expect([bad.calls.length, good.calls.length]).toEqual([1, 1]) })
  test('refuses long or fake audio without calling a model', async () => { const m = model('x'); expect(await code(transcribe(wav(61), [m.spec]))).toBe('INVALID_INPUT'); expect(await code(transcribe(new Uint8Array(500), [m.spec]))).toBe('INVALID_INPUT'); expect(m.calls.length).toBe(0) })
  test('a request that hangs is overtaken by the next one, stopped, and not held against the model', async () => {
    let stopped = false; const hung = { id: `voice-hung-${++n}`, model: new MockLanguageModelV4({ doGenerate: (o: any) => new Promise((_, no) => o.abortSignal.addEventListener('abort', () => { stopped = true; no(o.abortSignal.reason) })) }) }, good = model('two masala dosa'), t = performance.now()
    expect(await transcribe(wav(1), [hung, good.spec], 5_000, 50)).toBe('two masala dosa'); expect(performance.now() - t).toBeLessThan(1_000); expect(stopped).toBe(true); expect(isDown(hung.id)).toBe(false)
    expect(await code(transcribe(wav(1), [hung], 80, 20))).toBe('UNAVAILABLE'); expect(isDown(hung.id)).toBe(false)
  })
  test('a failure does not wait for the slow timer', async () => { const t = performance.now(); expect(await transcribe(wav(1), [model(new Error('overloaded')).spec, model('two masala dosa').spec], 5_000, 4_000)).toBe('two masala dosa'); expect(performance.now() - t).toBeLessThan(1_000) })
  test('a quick answer asks only one model', async () => { const a = model('two masala dosa'), b = model('two masala dosa'); await transcribe(wav(1), [a.spec, b.spec]); expect([a.calls.length, b.calls.length]).toEqual([1, 0]) })
  test('the model that hears Hinglish best is asked first', () => { const key = process.env.GEMINI_API_KEY; process.env.GEMINI_API_KEY = 'x'; try { expect(defaultEars()[0]!.id).toBe('gemini-3.1-flash-lite') } finally { if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key } })
  test.each([['1 2 masala dosa mangwa do', '2 masala dosa mangwa do'], ['hai 2 masala dosa mangwa do', '2 masala dosa mangwa do'], ['Ai, do masala dosa bhej do', 'do masala dosa bhej do'], ['1 ek chole bhature order kar do', 'ek chole bhature order kar do'], ['ek kadai paneer order kar do', 'ek kadai paneer order kar do'], ['bhai 2 masala dosa bhej do', 'bhai 2 masala dosa bhej do'], ['12 samosa bhej do', '12 samosa bhej do']])('%p: a stray sound before the number is dropped', async (said, text) => expect(await transcribe(wav(1), [model(said).spec])).toBe(text))
  test('says so when no model answers', async () => { expect(await code(transcribe(wav(1), [model(new Error('down')).spec]))).toBe('UNAVAILABLE') })
  test('the model is not given the menu, which made it write dishes that nobody said', async () => { const m = model('two masala dosa'); await transcribe(wav(1), [m.spec]); const sent = JSON.stringify(m.calls[0].prompt); expect(sent).toContain('Hinglish'); for (const d of ['Paneer Butter Masala', 'Chettinad Chicken', 'Mysore Masala Dosa']) expect(sent).not.toContain(d) })
  test('the model gets no tools and a short limit', async () => { const m = model('two masala dosa'); await transcribe(wav(1), [m.spec]); expect(m.calls[0].tools ?? []).toEqual([]); expect(m.calls[0].maxOutputTokens).toBeLessThanOrEqual(500) })
  test.each(['rice '.repeat(500), 'The capital of France is Paris.', 'The Mughal empire was founded by Babur in 1526.', 'def reverse(s): return s[::-1] # done for you', 'भारत की राजधानी नई दिल्ली है और नदी गंगा है', 'Once upon a time there lived a king'])('a model that obeys the recording is not shown: %p', async said => expect(await code(transcribe(wav(3), [model(said).spec]))).toBe('INVALID_INPUT'))
  test.each(['yaar ek haleem aur teen samosa bhej do', 'paneer wala hata do aur kuch sasta dikhao please', 'yaar kuch light sa dinner batao 300 se kam mein onion nahi chahiye', 'swap the paneer for something less spicy', 'cheaper one', 'how long will it take', 'thank you', 'momos', 'rating kya hai sabse', 'from Dosa Darbar 58', 'mera order kahan hai abhi tak', 'मुझे 250 के अंदर तीखा खाना चाहिए', 'I am allergic to peanuts and sesame', 'what else do you have there', 'not that one, the second one please'])('a real request is written down: %p', async said => expect(await transcribe(wav(4), [model(said).spec])).toBe(said))
  test('stops after a pause, gives up on silence, and never runs past a minute', () => {
    const run = (level: (ms: number) => number) => { const l = listener(); let ms = 0; while (ms < 90_000) { ms += 100; if (l.hear(level(ms))) break } return [ms, l.heard] }
    expect(run(ms => (ms > 500 && ms <= 2500 ? .1 : .002))).toEqual([5000, true])
    expect(run(ms => (ms > 500 && ms <= 1500 || ms > 3800 && ms <= 5000 ? .1 : .002))).toEqual([7500, true])
    expect(run(() => .002)).toEqual([10_000, false]); { const l = listener(); for (let ms = 100; ms < 2000; ms += 100) l.hear(0); expect(l.dead).toBe(false); l.hear(0); expect(l.dead).toBe(true); l.hear(.0001); expect(l.dead).toBe(false) }
    expect(run(ms => (ms % 1000 ? .1 : .002))).toEqual([59_000, true])
    expect(run(ms => (ms > 1000 && ms <= 3000 ? .12 : .02))).toEqual([5500, true])
  })
})

describe('the right microphone', () => {
  const mac = [['default', 'Default - BlackHole 2ch (Virtual)'], ['bh', 'BlackHole 2ch (Virtual)'], ['eq', 'eqMac (Virtual)'], ['teams', 'Microsoft Teams Audio Device (Virtual)'], ['usb', 'Blue Yeti (046d:0ab7)'], ['air', 'MacBook Air Microphone (Built-in)']]
  const media = (list: string[][], given: string, broken: string[] = []) => {
    const open: any[] = [], stream = (id: string) => { const s = { id, on: true, getTracks: () => [{ stop: () => { s.on = false } }], getAudioTracks: () => [{ label: list.find(d => d[0] === id)![1] }] }; open.push(s); return s as any }
    return { open, enumerateDevices: async () => list.map(([deviceId, label]) => ({ kind: 'audioinput', deviceId, label })) as any, getUserMedia: async (c: any) => { const id = c.audio.deviceId?.exact ?? given; if (broken.includes(id)) throw new DOMException('busy', 'NotReadableError'); return stream(id) } }
  }
  const yes = async () => true, sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  const left = (m: ReturnType<typeof media>) => m.open.filter(s => s.on).map(s => s.id)
  test('a virtual cable is swapped for the built-in microphone, and is let go', async () => { for (const given of ['default', 'bh', 'eq', 'teams']) { const m = media(mac, given); expect(micName(await openMic([], m, yes, 50))).toBe('MacBook Air Microphone (Built-in)'); expect(left(m)).toEqual(['air']) } })
  test('a real microphone that the browser chose is kept, and only that one is opened', async () => { const m = media(mac, 'usb'); expect(micName(await openMic([], m, yes, 50))).toBe('Blue Yeti (046d:0ab7)'); expect(m.open.length).toBe(1) })
  test('the system default comes first when it is real', () => { expect(realMics([{ kind: 'audioinput', deviceId: 'air', label: 'MacBook Air Microphone (Built-in)' }, { kind: 'audioinput', deviceId: 'default', label: 'Default - AirPods' }, { kind: 'audiooutput', deviceId: 'x', label: 'Speakers' }, { kind: 'audioinput', deviceId: '', label: '' }]).map(d => d.deviceId)).toEqual(['default', 'air']) })
  test('one that is busy or was silent is passed over', async () => { expect(left(await (async () => { const m = media(mac, 'bh', ['air']); await openMic([], m, yes, 50); return m })())).toEqual(['usb']); const m = media(mac, 'air'); expect(micName(await openMic(['MacBook Air Microphone (Built-in)'], m, yes, 50))).toBe('Blue Yeti (046d:0ab7)') })
  test('with nothing better the first one stays, and the message says what is wrong', async () => { const m = media(mac.slice(0, 4), 'bh'); expect(micName(await openMic([], m, yes, 50))).toBe('BlackHole 2ch (Virtual)'); expect(left(m)).toEqual(['bh']); expect(heardNothing('BlackHole 2ch (Virtual)')).toStartWith('BlackHole 2ch is a virtual device'); expect(heardNothing('MacBook Air Microphone (Built-in)')).toStartWith('I heard nothing from MacBook Air Microphone.') })
  test('a browser that never answers is given up on, and a late microphone is closed', async () => {
    const m = media(mac, 'air'), slow = { ...m, getUserMedia: async (c: any) => { await sleep(90); return m.getUserMedia(c) } }
    expect(await openMic([], slow, yes, 20).then(() => 'open', e => e.name)).toBe('TimeoutError'); await sleep(120); expect(m.open.length).toBe(1); expect(left(m)).toEqual([])
  })
  test('someone still reading the permission box is not hurried', async () => {
    const m = media(mac, 'air'); let ok = false; const box = { ...m, getUserMedia: async (c: any) => { await sleep(90); ok = true; return m.getUserMedia(c) } }
    expect(micName(await openMic([], box, async () => ok, 20))).toBe('MacBook Air Microphone (Built-in)'); await sleep(60); expect(left(m)).toEqual(['air'])
  })
})
