const RATE = 24_000
let ctx: AudioContext | undefined, playing = new Set<AudioBufferSourceNode>(), turn = 0

// Browsers allow sound only from a context that was started inside a tap, so the microphone button calls this.
export function wake() { try { ctx ??= new AudioContext({ sampleRate: RATE }); void ctx.resume() } catch { ctx = undefined } }
export function hush() { turn++; for (const s of playing) try { s.stop() } catch {} playing = new Set() }
export function samples(bytes: Uint8Array): Float32Array<ArrayBuffer> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Float32Array(bytes.byteLength >> 1)
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32_768
  return out
}
function queue(on: AudioContext, sound: AudioBuffer, at: number): number {
  const s = on.createBufferSource(), from = Math.max(at, on.currentTime + .06)
  s.buffer = sound; s.connect(on.destination); s.onended = () => playing.delete(s); playing.add(s); s.start(from)
  return from + sound.duration
}
// Returns false when nothing was played, so the caller can read the text another way.
export async function play(get: () => Promise<Response>): Promise<boolean> {
  hush()
  const mine = turn, on = ctx
  if (!on || on.state !== 'running') return false
  let started = false
  try {
    const res = await get()
    if (res.status !== 200 || !res.body) return false
    if (!res.headers.get('content-type')?.startsWith('audio/l16')) { const sound = await on.decodeAudioData(await res.arrayBuffer()); if (mine === turn) queue(on, sound, 0); return true }
    const reader = res.body.getReader()
    let at = 0, odd = new Uint8Array(0)
    for (;;) {
      const { done, value } = await reader.read()
      if (mine !== turn) { void reader.cancel(); return true }
      if (done) return started
      const bytes = new Uint8Array(odd.length + value.length); bytes.set(odd); bytes.set(value, odd.length)
      const even = bytes.length & ~1; odd = bytes.slice(even)
      if (!even) continue
      const data = samples(bytes.subarray(0, even)), sound = on.createBuffer(1, data.length, RATE)
      sound.copyToChannel(data, 0); at = queue(on, sound, at); started = true
    }
  } catch { return started || mine !== turn }
}
