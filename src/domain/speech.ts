export const plainSpeech = (text: string) => text.replace(/₹\s?([\d,]*\d)/g, (_, n: string) => `${n} ${n === '1' ? 'rupee' : 'rupees'}`).replace(/\s*×\s*/g, ' ').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim()

export interface VoiceLike { lang: string; localService: boolean }
export function pickVoice<V extends VoiceLike>(voices: readonly V[]): V | undefined {
  const l = voices.filter(v => v.lang.replace('_', '-').toLowerCase().startsWith('en-in'))
  return l.find(v => v.localService) ?? l[0]
}
