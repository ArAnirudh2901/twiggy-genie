import { cutSilence, encodeWav, isLoud, RATE } from '@/domain/wav'
import { micName, openMic } from './mics'

const TICK = 100, QUIET_AFTER = 2_500, GIVE_UP = 10_000, LONGEST = 59_000, DEAD_AFTER = 2_000
export interface Recording { mic: string; dead(): boolean; stop(): void; cancel(): void; wav: Promise<Uint8Array<ArrayBuffer> | null> }
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

export function listener(giveUp = GIVE_UP) {
  let floor = Infinity, heard = false, quiet = 0, total = 0, alive = false
  return { get heard() { return heard }, get dead() { return !alive && total >= DEAD_AFTER }, hear(level: number): boolean {
    total += TICK; alive ||= level > 0; floor = Math.min(floor, Math.max(level, .001))
    if (isLoud(level, floor)) { heard = true; quiet = 0 } else quiet += TICK
    return total >= LONGEST || (heard ? quiet >= QUIET_AFTER : total >= giveUp)
  } }
}

export async function record(onLevel: (level: number, heard: boolean) => void, silent: string[] = [], giveUp?: number): Promise<Recording> {
  const stream = await openMic(silent)
  const ctx = new AudioContext(), meter = ctx.createAnalyser(), rec = new MediaRecorder(stream), parts: Blob[] = [], ear = listener(giveUp), frame = new Float32Array(meter.fftSize)
  let cancelled = false, measured = false, dead = false
  ctx.createMediaStreamSource(stream).connect(meter); void ctx.resume()
  const stop = () => { if (rec.state !== 'inactive') rec.stop() }
  const timer = setInterval(() => {
    let level = .02
    if (ctx.state === 'running') { measured = true; meter.getFloatTimeDomainData(frame); level = Math.sqrt(frame.reduce((s, x) => s + x * x, 0) / frame.length) }
    const over = ear.hear(level)
    if (measured) onLevel(level, ear.heard)
    if (ear.dead) dead = true
    if (over || dead) stop()
  }, TICK)
  const wav = new Promise<Uint8Array<ArrayBuffer> | null>((resolve, reject) => {
    rec.ondataavailable = e => { if (e.data.size) parts.push(e.data) }
    rec.onstop = async () => {
      clearInterval(timer); stream.getTracks().forEach(t => t.stop())
      try {
        if (cancelled || !parts.length || (measured && !ear.heard)) return resolve(null)
        const sound = await ctx.decodeAudioData(await new Blob(parts, { type: rec.mimeType }).arrayBuffer())
        const small = new OfflineAudioContext(1, Math.ceil(sound.duration * RATE), RATE), source = small.createBufferSource()
        source.buffer = sound; source.connect(small.destination); source.start()
        resolve(encodeWav(cutSilence((await small.startRendering()).getChannelData(0))))
      } catch (e) { reject(e) } finally { void ctx.close() }
    }
  })
  rec.start()
  return { mic: micName(stream), dead: () => dead, stop, cancel: () => { cancelled = true; stop() }, wav }
}
