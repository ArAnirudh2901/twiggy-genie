import { encodeWav, isLoud, RATE } from '@/domain/wav'

const TICK = 100, QUIET_AFTER = 1_500, GIVE_UP = 7_000, LONGEST = 15_000
export interface Recording { /** The microphone in use, by name. */ mic: string; stop(): void; cancel(): void; /** The speech, or null when nothing was heard or it was cancelled. */ wav: Promise<Uint8Array<ArrayBuffer> | null> }
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

/** Decides from the loudness of each tick when someone has started and finished talking. */
export function listener() {
  let floor = Infinity, heard = false, quiet = 0, total = 0
  return { get heard() { return heard }, /** Returns true when it is time to stop. */ hear(level: number): boolean {
    total += TICK; floor = Math.min(floor, Math.max(level, .001))
    if (isLoud(level, floor)) { heard = true; quiet = 0 } else quiet += TICK
    return total >= LONGEST || (heard ? quiet >= QUIET_AFTER : total >= GIVE_UP)
  } }
}

/** Records one spoken sentence. It stops by itself after a pause, and always lets go of the microphone. */
export async function record(onLevel: (level: number, heard: boolean) => void = () => {}): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
  const ctx = new AudioContext(), meter = ctx.createAnalyser(), rec = new MediaRecorder(stream), parts: Blob[] = [], ear = listener(), frame = new Float32Array(meter.fftSize)
  let cancelled = false, measured = false
  ctx.createMediaStreamSource(stream).connect(meter); void ctx.resume()
  const stop = () => { if (rec.state !== 'inactive') rec.stop() }
  const timer = setInterval(() => {
    // Without a running meter, only the person or the time limit ends the recording.
    let level = .02
    if (ctx.state === 'running') { measured = true; meter.getFloatTimeDomainData(frame); level = Math.sqrt(frame.reduce((s, x) => s + x * x, 0) / frame.length) }
    const over = ear.hear(level)
    if (measured) onLevel(level, ear.heard)
    if (over) stop()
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
        resolve(encodeWav((await small.startRendering()).getChannelData(0)))
      } catch (e) { reject(e) } finally { void ctx.close() }
    }
  })
  rec.start()
  return { mic: stream.getAudioTracks()[0]?.label.replace(/^Default - /, '') ?? '', stop, cancel: () => { cancelled = true; stop() }, wav }
}
