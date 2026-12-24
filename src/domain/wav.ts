/** The one audio format Genie uses: 16 kHz, mono, 16-bit. Every browser can produce it and Gemini accepts it. */
export const RATE = 16_000
export const MAX_SECONDS = 20
const HEADER = 44
export function encodeWav(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER + samples.length * 2), v = new DataView(out.buffer), tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i) }
  tag(0, 'RIFF'); v.setUint32(4, out.length - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => v.setInt16(HEADER + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true))
  return out
}
/** Loud enough above the background to be a voice. The fixed part stays low, because many laptops have the microphone turned down. */
export const isLoud = (level: number, floor: number) => level > Math.max(.002, floor * 2)
/** True when at least 0.3 s stands out from the background. Asked to write down silence, a model invents an order. */
export function hasSpeech(b: Uint8Array): boolean {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), step = RATE / 10, levels: number[] = []
  for (let at = HEADER; at + step * 2 <= b.length; at += step * 2) { let sum = 0; for (let i = 0; i < step; i++) sum += (v.getInt16(at + i * 2, true) / 32768) ** 2; levels.push(Math.sqrt(sum / step)) }
  const floor = Math.max(.001, [...levels].sort((x, y) => x - y)[Math.floor(levels.length / 10)] ?? 0)
  return levels.filter(l => isLoud(l, floor)).length >= 3
}
/** Length in seconds, or null when the bytes are not exactly what encodeWav writes. */
export function wavSeconds(b: Uint8Array): number | null {
  if (b.length <= HEADER) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (at: number) => String.fromCharCode(...b.subarray(at, at + 4))
  const ok = tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(12) === 'fmt ' && tag(36) === 'data' && v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === RATE && v.getUint16(34, true) === 16 && v.getUint32(40, true) === b.length - HEADER
  return ok ? (b.length - HEADER) / (RATE * 2) : null
}
