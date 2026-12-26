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

// Browsers can hand over a virtual audio cable (BlackHole, Teams, eqMac) as the microphone. It records pure silence.
export async function openMic(silent: string[] = [], media: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'> = navigator.mediaDevices): Promise<MediaStream> {
  const given = await media.getUserMedia({ audio: SOUND })
  if (!isVirtual(micName(given)) && !silent.includes(micName(given))) return given
  for (const d of realMics(await media.enumerateDevices().catch(() => []), silent)) {
    const real = await media.getUserMedia({ audio: { ...SOUND, deviceId: { exact: d.deviceId } } }).catch(() => null)
    if (real) { given.getTracks().forEach(t => t.stop()); return real }
  }
  return given
}
