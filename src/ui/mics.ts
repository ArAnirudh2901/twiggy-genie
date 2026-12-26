type Device = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'label'>
const VIRTUAL = /virtual|blackhole|soundflower|loopback|vb-?(?:audio|cable)|cable output|voicemeeter|eqmac|teams audio|zoomaudio|background music|stereo mix|^monitor of/i
const BUILT_IN = /built-?in|internal|macbook|imac/i, SOUND = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }

const plain = (label: string) => label.replace(/^(?:Default|Communications) - /, '')
export const micName = (s: MediaStream) => plain(s.getAudioTracks()[0]?.label ?? '')
export const shortName = (label: string) => label.replace(/\s*\((?:built-in|virtual|bluetooth|[\da-f]{4}:[\da-f]{4})\)$/i, '')
export const isVirtual = (label: string) => VIRTUAL.test(label)
export const heardNothing = (label = '') => (isVirtual(label) ? `${shortName(label)} is a virtual device, not a microphone, and it is silent. Connect a microphone or choose one in your browser settings, then try again.` : `I heard nothing${label && ` from ${shortName(label)}`}. Check that it is the right microphone and that its input volume is up, then try again.`)

export function realMics<D extends Device>(all: D[], silent: string[] = []): D[] {
  const rank = (d: D) => (d.label.startsWith('Default - ') ? 0 : BUILT_IN.test(d.label) ? 1 : 2)
  return all.filter(d => d.kind === 'audioinput' && d.deviceId && d.label && !isVirtual(d.label) && !silent.includes(plain(d.label))).sort((a, b) => rank(a) - rank(b))
}

type Media = Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>
const allowed = async () => (await navigator.permissions.query({ name: 'microphone' as PermissionName }).catch(() => null))?.state === 'granted'
const close = (s: MediaStream) => s.getTracks().forEach(t => t.stop())

// A browser may never answer, even with permission. Someone still reading the permission box gets all the time they need.
async function ask(media: Media, audio: MediaTrackConstraints, may: () => Promise<boolean>, wait: number): Promise<MediaStream> {
  let done = false
  const answer = media.getUserMedia({ audio }), stuck = async (): Promise<never> => {
    for (let before = await may(); ;) {
      await new Promise(r => setTimeout(r, wait))
      const now = !done && await may()
      if (before && now) throw new DOMException('The browser did not open the microphone.', 'TimeoutError')
      if (done) return new Promise<never>(() => {})
      before = now
    }
  }
  try { return await Promise.race([answer, stuck()]) } catch (e) { answer.then(close, () => {}); throw e } finally { done = true }
}

// Browsers can hand over a virtual audio cable (BlackHole, Teams, eqMac) as the microphone. It records pure silence.
export async function openMic(silent: string[] = [], media: Media = navigator.mediaDevices, may = allowed, wait = 6_000): Promise<MediaStream> {
  const given = await ask(media, SOUND, may, wait)
  if (!isVirtual(micName(given)) && !silent.includes(micName(given))) return given
  for (const d of realMics(await media.enumerateDevices().catch(() => []), silent)) {
    const real = await ask(media, { ...SOUND, deviceId: { exact: d.deviceId } }, may, wait).catch(() => null)
    if (real) { close(given); return real }
  }
  return given
}
