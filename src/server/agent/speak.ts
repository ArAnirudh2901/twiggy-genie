import { plainSpeech } from '@/domain/speech'
import { isDown, markDown } from './models'

export const VOICE = 'en-in-csagent-1'
const MOUTHS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'], LONGEST = 600
type Reader = (model: string, text: string, signal: AbortSignal) => AsyncGenerator<Uint8Array<ArrayBuffer>>

function soundIn(line: string): Uint8Array<ArrayBuffer> | null {
  if (!line.startsWith('data:')) return null
  const part = JSON.parse(line.slice(5)).candidates?.[0]?.content?.parts?.find((p: { inlineData?: unknown }) => p.inlineData)
  return part ? new Uint8Array(Buffer.from(part.inlineData.data, 'base64')) : null
}
async function* read(model: string, text: string, signal: AbortSignal): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal, headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY?.trim() ?? '', 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } } }),
  })
  if (!res.ok) throw Object.assign(new Error(`speech failed with ${res.status}`), { statusCode: res.status, responseBody: (await res.text()).slice(0, 2000) })
  let rest = ''
  for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + part).split('\n'); rest = lines.pop()!
    for (const line of lines) { const sound = soundIn(line); if (sound?.length) yield sound }
  }
}

// The free quota is small, so no sound is a normal answer and the browser reads the text itself.
export async function speak(text: string, gone: AbortSignal, reader: Reader = read, patience = 3_500): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null> {
  if (!text || text.length > LONGEST || (reader === read && !process.env.GEMINI_API_KEY?.trim())) return null
  for (const model of MOUTHS) {
    if (isDown(model) || gone.aborted) continue
    const stop = new AbortController(), sound = reader(model, plainSpeech(text), AbortSignal.any([gone, stop.signal, AbortSignal.timeout(25_000)])), slow = setTimeout(() => stop.abort(), patience)
    try {
      const first = await sound.next()
      if (first.done) throw new Error('empty reply')
      return new ReadableStream({
        start: out => out.enqueue(first.value),
        async pull(out) { try { const next = await sound.next(); if (next.done) out.close(); else out.enqueue(next.value) } catch { out.close() } },
        cancel: () => stop.abort(),
      })
    } catch (e) { if (!gone.aborted) markDown(model, e) } finally { clearTimeout(slow) }
  }
  return null
}
export function isPersonal(text: string, user: { name: string; email: string | null; address: string; recipient: string | null; places: { address: string; label?: string }[] }): boolean {
  const said = text.toLowerCase()
  return [user.name, user.email, user.address, user.recipient, ...user.places.map(p => p.address)].some(own => !!own && own.trim().length > 2 && said.includes(own.trim().toLowerCase()))
}
