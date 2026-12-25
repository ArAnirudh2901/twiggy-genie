import { describe, expect, test } from 'bun:test'
import { MockLanguageModelV4 } from 'ai/test'
import { encodeWav, hasSpeech, RATE, wavSeconds } from '@/domain/wav'
import { transcribe } from '@/server/agent/voice'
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
  test('refuses long or fake audio without calling a model', async () => { const m = model('x'); expect(await code(transcribe(wav(21), [m.spec]))).toBe('INVALID_INPUT'); expect(await code(transcribe(new Uint8Array(500), [m.spec]))).toBe('INVALID_INPUT'); expect(m.calls.length).toBe(0) })
  test('says so when no model answers', async () => { expect(await code(transcribe(wav(1), [model(new Error('down')).spec]))).toBe('UNAVAILABLE') })
  test('the model gets no tools and a short limit', async () => { const m = model('two masala dosa'); await transcribe(wav(1), [m.spec]); expect(m.calls[0].tools ?? []).toEqual([]); expect(m.calls[0].maxOutputTokens).toBeLessThanOrEqual(200) })
  test.each(['rice '.repeat(500), 'The capital of France is Paris.', 'The Mughal empire was founded by Babur in 1526.', 'def reverse(s): return s[::-1] # done for you', 'भारत की राजधानी नई दिल्ली है और नदी गंगा है', 'Once upon a time there lived a king'])('a model that obeys the recording is not shown: %p', async said => expect(await code(transcribe(wav(3), [model(said).spec]))).toBe('INVALID_INPUT'))
  test.each(['cheaper one', 'how long will it take', 'thank you', 'momos', 'rating kya hai sabse', 'from Dosa Darbar 58', 'mera order kahan hai abhi tak', 'मुझे 250 के अंदर तीखा खाना चाहिए', 'I am allergic to peanuts and sesame', 'what else do you have there', 'not that one, the second one please'])('a real request is written down: %p', async said => expect(await transcribe(wav(4), [model(said).spec])).toBe(said))
  test('stops after a pause, gives up on silence, and never runs past 15 seconds', () => {
    const run = (level: (ms: number) => number) => { const l = listener(); let ms = 0; while (ms < 60_000) { ms += 100; if (l.hear(level(ms))) break } return [ms, l.heard] }
    expect(run(ms => (ms > 500 && ms <= 2500 ? .1 : .002))).toEqual([4000, true])
    expect(run(() => .002)).toEqual([7000, false]); expect(run(() => 0)).toEqual([7000, false])
    expect(run(ms => (ms % 1000 ? .1 : .002))).toEqual([15000, true])
    expect(run(ms => (ms > 1000 && ms <= 3000 ? .12 : .02))).toEqual([4500, true])
  })
})
