'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { clipFor, clipName } from '@/domain/clips'
import { pickVoice, plainSpeech } from '@/domain/speech'
import { isUnfinished } from '@/domain/utterance'
import { ApiError, scope, signed } from './api'
import { heardNothing, shortName } from './mics'
import { canRecord, record, type Recording } from './recorder'
import { hush, play, wake } from './speaker'

interface Recogniser { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
const getCtor = () => { const w = window as unknown as Record<string, unknown>; return (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Recogniser) | undefined }
const BLOCKED = 'The microphone is blocked. Allow it for this site in your browser settings.', NO_MIC = 'No microphone was found.', FAILED = 'Voice input failed. Type instead.'
const MIC_PROBLEM: Record<string, string> = { NotAllowedError: BLOCKED, SecurityError: BLOCKED, NotFoundError: NO_MIC, NotReadableError: 'Another app is using the microphone.', TimeoutError: 'Your browser did not open the microphone. Restart the browser and try again, or type your order.' }
async function writeDown(wav: Uint8Array<ArrayBuffer>): Promise<string> {
  let res: Response
  try { res = await signed('/api/voice', { method: 'POST', headers: { 'content-type': 'audio/wav' }, body: wav }) } catch { throw new ApiError('No connection. Check your internet and try again.', 0) }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error?.message ?? FAILED, res.status)
  return data.text
}

export function useVoice(onText: (text: string, final: boolean) => void) {
  const [supported, setSupported] = useState(false), [state, setState] = useState<'idle' | 'listening' | 'writing'>('idle'), [problem, setProblem] = useState(''), [heard, setHeard] = useState(false), [using, setUsing] = useState(''), mic = useRef<HTMLButtonElement>(null)
  const live = useRef<{ stop(): void; cancel(): void } | null>(null), turn = useRef(0), cb = useRef(onText)
  cb.current = onText
  useEffect(() => {
    setSupported(!!getCtor() || canRecord()); window.speechSynthesis?.getVoices()
    return () => { turn.current++; live.current?.cancel(); hush(); window.speechSynthesis?.cancel() }
  }, [])
  const finish = useCallback((message = '') => { live.current = null; setState('idle'); setProblem(message); setHeard(false); setUsing('') }, [])

  const recordOnce = useCallback(async (mine: number, before = ''): Promise<void> => {
    const send = (text: string) => { finish(); cb.current(text, true) }
    try {
      const silent: string[] = []
      let ended = false
      let r: Recording, wav: Awaited<Recording['wav']>
      for (;;) {
        r = await record((level, on) => { if (turn.current !== mine) return; mic.current?.style.setProperty('--level', String(Math.max(0, Math.min(1, (20 * Math.log10(level + 1e-6) + 52) / 34)))); setHeard(on) }, silent, before ? 5_000 : undefined)
        if (turn.current !== mine) return r.cancel()
        const now = r; live.current = { stop: () => { ended = true; now.stop() }, cancel: now.cancel }; setUsing(shortName(r.mic) || 'your microphone')
        wav = await r.wav
        if (turn.current !== mine) return
        if (!r.dead() || silent.includes(r.mic)) break
        silent.push(r.mic); live.current = null; setUsing('')
      }
      if (!wav) return before ? send(before) : finish(heardNothing(r.mic))
      live.current = null; setState('writing')
      const more = await writeDown(wav), text = [before, more].filter(Boolean).join(' ')
      if (turn.current !== mine) return
      if (!text) return finish('I could not make out any words. Try again, or type it.')
      // "One dosa and" is half an order, so the microphone opens again for the rest.
      if (more && !ended && isUnfinished(text)) { setState('listening'); setHeard(false); return await recordOnce(mine, text) }
      send(text)
    } catch (e) { if (turn.current !== mine) return; if (before) send(before); else finish(e instanceof ApiError ? e.message : (MIC_PROBLEM[(e as Error).name] ?? FAILED)) }
  }, [finish])

  const start = useCallback(() => {
    const mine = ++turn.current, Ctor = getCtor()
    setProblem(''); setHeard(false); setUsing(''); setState('listening'); hush(); wake()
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
      finish(error === 'no-speech' ? heardNothing() : FAILED)
    }
    live.current = { stop: () => { asked = true; r.stop() }, cancel: () => r.abort() }
    try { r.start(); setUsing('your microphone') } catch { finish(FAILED) }
  }, [finish, recordOnce])
  const stop = useCallback(() => { if (live.current) live.current.stop(); else { turn.current++; finish() } }, [finish])
  const cancel = useCallback(() => { turn.current++; live.current?.cancel(); finish(); hush(); window.speechSynthesis?.cancel() }, [finish])
  const speak = useCallback(async (said: string) => {
    const text = said.trim(), s = window.speechSynthesis, clip = clipFor(text), mine = turn.current
    if (!text) return
    s?.cancel()
    if (await play(() => (clip ? fetch(clip) : signed('/api/speak', { method: 'POST', headers: { 'x-twiggy-chat': scope.chat ?? '', 'x-twiggy-reply': clipName(text) }, signal: AbortSignal.timeout(20_000) }))) || !s || turn.current !== mine) return
    const voice = pickVoice(s.getVoices()), u = new SpeechSynthesisUtterance(plainSpeech(text))
    u.lang = voice?.lang.replace('_', '-') ?? 'en-IN'; if (voice) u.voice = voice
    s.cancel(); s.speak(u)
  }, [])
  return { supported, using, state, listening: state !== 'idle', problem, heard, mic, start, stop, cancel, speak }
}
