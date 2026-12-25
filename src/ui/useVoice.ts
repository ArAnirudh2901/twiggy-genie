'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { hindiSpeech, pickVoice, plainSpeech } from '@/domain/speech'
import { ApiError, signed } from './api'
import { canRecord, record } from './recorder'

interface Recogniser { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
const getCtor = () => { const w = window as unknown as Record<string, unknown>; return (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Recogniser) | undefined }
const BLOCKED = 'The microphone is blocked. Allow it for this site in your browser settings.', nothing = (mic = '') => `I heard nothing${mic && ` from ${mic}`}. Check that it is the right microphone and that its input volume is up, then try again.`, NO_MIC = 'No microphone was found.', FAILED = 'Voice input failed. Type instead.'
const MIC_PROBLEM: Record<string, string> = { NotAllowedError: BLOCKED, SecurityError: BLOCKED, NotFoundError: NO_MIC, NotReadableError: 'Another app is using the microphone.' }
async function writeDown(wav: Uint8Array<ArrayBuffer>): Promise<string> {
  let res: Response
  try { res = await signed('/api/voice', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav }) } catch { throw new ApiError('No connection. Check your internet and try again.', 0) }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error?.message ?? FAILED, res.status)
  return data.text
}

/**
 * Speech in and out. Genie records the sentence and has the server write it down, the same way in every browser.
 * The browser's own recognition is used only where recording is missing: it often fails, and the first words are lost with it.
 */
export function useVoice(onText: (text: string, final: boolean) => void) {
  const [supported, setSupported] = useState(false), [state, setState] = useState<'idle' | 'listening' | 'writing'>('idle'), [problem, setProblem] = useState(''), [heard, setHeard] = useState(false), mic = useRef<HTMLButtonElement>(null)
  const live = useRef<{ stop(): void; cancel(): void } | null>(null), turn = useRef(0), cb = useRef(onText)
  cb.current = onText
  useEffect(() => {
    setSupported(!!getCtor() || canRecord()); window.speechSynthesis?.getVoices()
    return () => { turn.current++; live.current?.cancel(); window.speechSynthesis?.cancel() }
  }, [])
  const finish = useCallback((message = '') => { live.current = null; setState('idle'); setProblem(message); setHeard(false) }, [])

  const recordOnce = useCallback(async (mine: number) => {
    try {
      // The button's ring follows the voice, so a dead microphone shows at once.
      const r = await record((level, on) => { if (turn.current !== mine) return; mic.current?.style.setProperty('--level', String(Math.max(0, Math.min(1, (20 * Math.log10(level + 1e-6) + 52) / 34)))); setHeard(on) })
      if (turn.current !== mine) return r.cancel()
      live.current = r
      const wav = await r.wav
      if (turn.current !== mine) return
      if (!wav) return finish(nothing(r.mic))
      live.current = null; setState('writing')
      const text = await writeDown(wav)
      if (turn.current !== mine) return
      finish(text ? '' : 'I could not make out any words. Try again, or type it.')
      if (text) cb.current(text, true)
    } catch (e) { if (turn.current === mine) finish(e instanceof ApiError ? e.message : (MIC_PROBLEM[(e as Error).name] ?? FAILED)) }
  }, [finish])

  const start = useCallback(() => {
    const mine = ++turn.current, Ctor = getCtor()
    setProblem(''); setHeard(false); setState('listening')
    // iPhones only let a page talk later if it has talked during a tap.
    const s = window.speechSynthesis; s?.cancel(); s?.speak(new SpeechSynthesisUtterance(''))
    if (!Ctor || canRecord()) return void recordOnce(mine)
    const r = new Ctor(); r.lang = 'en-IN'; r.interimResults = true; r.continuous = false
    let text = '', error = '', asked = false
    r.onresult = e => { if (turn.current !== mine) return; text = Array.from(e.results, x => x[0]!.transcript).join(' ').trim(); cb.current(text, false) }
    r.onerror = e => { error = e.error }
    r.onend = () => {
      if (turn.current !== mine) return
      if (text) { finish(); return cb.current(text, true) }
      if (asked) return finish()
      if (error === 'not-allowed') return finish(BLOCKED)
      if (error === 'audio-capture') return finish(NO_MIC)
      finish(error === 'no-speech' ? nothing() : FAILED)
    }
    live.current = { stop: () => { asked = true; r.stop() }, cancel: () => r.abort() }
    try { r.start() } catch { finish(FAILED) }
  }, [finish, recordOnce])
  /** Stop talking and use what was said. While the microphone is still opening, or the text is on its way, this cancels. */
  const stop = useCallback(() => { if (live.current) live.current.stop(); else { turn.current++; finish() } }, [finish])
  /** Drop everything, for example when another chat opens. */
  const cancel = useCallback(() => { turn.current++; live.current?.cancel(); finish(); window.speechSynthesis?.cancel() }, [finish])
  const speak = useCallback((text: string) => {
    const s = window.speechSynthesis
    if (!s || !text) return
    const { voice, hindi } = pickVoice(s.getVoices()), u = new SpeechSynthesisUtterance(hindi ? hindiSpeech(text) : plainSpeech(text))
    u.lang = voice?.lang.replace('_', '-') ?? 'en-IN'; if (voice) u.voice = voice
    s.cancel(); s.speak(u)
  }, [])
  return { supported, state, listening: state !== 'idle', problem, heard, mic, start, stop, cancel, speak }
}
