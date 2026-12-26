export const RATE = 16_000
export const MAX_SECONDS = 60
const HEADER = 44
export function encodeWav(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER + samples.length * 2), v = new DataView(out.buffer), tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i) }
  tag(0, 'RIFF'); v.setUint32(4, out.length - 8, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); tag(36, 'data'); v.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => v.setInt16(HEADER + i * 2, Math.max(-1, Math.min(1, s)) * 32767, true))
  return out
}
export const isLoud = (level: number, floor: number) => level > Math.max(.002, floor * 2)
export function loudSeconds(b: Uint8Array): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), step = RATE / 10, levels: number[] = []
  for (let at = HEADER; at + step * 2 <= b.length; at += step * 2) { let sum = 0; for (let i = 0; i < step; i++) sum += (v.getInt16(at + i * 2, true) / 32768) ** 2; levels.push(Math.sqrt(sum / step)) }
  const floor = Math.max(.001, [...levels].sort((x, y) => x - y)[Math.floor(levels.length / 10)] ?? 0)
  return levels.filter(l => isLoud(l, floor)).length / 10
}
// Keeps 0.3 seconds around every sound, because the first and last letters of a word are quiet.
export function cutSilence(x: Float32Array): Float32Array {
  const step = RATE / 50, n = Math.floor(x.length / step), keep = new Uint8Array(n), levels = Array.from({ length: n }, (_, i) => { let sum = 0; for (let k = i * step; k < (i + 1) * step; k++) sum += x[k]! ** 2; return Math.sqrt(sum / step) })
  const floor = Math.max(.001, [...levels].sort((a, b) => a - b)[Math.floor(n / 10)] ?? 0)
  levels.forEach((l, i) => { if (isLoud(l, floor)) keep.fill(1, Math.max(0, i - 15), i + 16) })
  const size = keep.reduce((s, k) => s + k, 0)
  if (!size) return x
  const out = new Float32Array(size * step); let at = 0
  keep.forEach((k, i) => { if (k) { out.set(x.subarray(i * step, (i + 1) * step), at); at += step } })
  return out
}
export const hasSpeech = (b: Uint8Array) => loudSeconds(b) >= .3
export function wavSeconds(b: Uint8Array): number | null {
  if (b.length <= HEADER) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), tag = (at: number) => String.fromCharCode(...b.subarray(at, at + 4))
  const ok = tag(0) === 'RIFF' && tag(8) === 'WAVE' && tag(12) === 'fmt ' && tag(36) === 'data' && v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === RATE && v.getUint16(34, true) === 16 && v.getUint32(40, true) === b.length - HEADER
  return ok ? (b.length - HEADER) / (RATE * 2) : null
}
