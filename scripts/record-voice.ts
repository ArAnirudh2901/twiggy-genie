// Records every fixed reply once. Needs GEMINI_API_KEY and ffmpeg. Run again after changing a reply in say.ts: only missing clips are made.
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clipName } from '@/domain/clips'
import { plainSpeech } from '@/domain/speech'
import { fixedReplies } from '@/server/agent/say'
import { VOICE } from '@/server/agent/speak'

const KEY = process.env.GEMINI_API_KEY, DIR = 'public/voice', MODEL = process.env.VOICE_MODEL ?? 'gemini-3.8-flash-lite-tts', PER_REQUEST = 10
if (!KEY) throw new Error('GEMINI_API_KEY is missing')
const google = async (model: string, body: object): Promise<any> => {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': KEY, 'content-type': 'application/json' }, signal: AbortSignal.timeout(90_000), body: JSON.stringify(body) }), data = await res.json() as any
  if (!res.ok) throw new Error(`${res.status} ${JSON.stringify(data.error?.details?.flatMap((d: any) => d.violations ?? []).map((v: any) => `${v.quotaId} ${v.quotaValue}`))} ${String(data.error?.message).slice(0, 160)}`)
  return data.candidates?.[0]?.content?.parts ?? []
}
const run = (...cmd: string[]) => { const p = Bun.spawnSync(cmd); if (p.exitCode) throw new Error(`${cmd[0]} failed: ${p.stderr.toString().slice(-300)}`); return p.stderr.toString() }
const HINDI = 'अa आa इi ईi उu ऊu एe ऐe ओo औo ऑo ाa िi ीi ुu ूu ेe ैe ोo ौo ॉo कk खk गg घg चc छc जj झj टt ठt डd ढd तt थt दd धd नn णn पp फp बb भb मm यy रr लl वv शs षs सs हh ड़r ढ़r ज़j फ़p'.split(' ').map(p => [p.slice(0, -1), p.at(-1)!] as const).sort((a, b) => b[0].length - a[0].length)
const bones = (s: string) => HINDI.reduce((t, [h, l]) => t.replaceAll(h, l), s.normalize('NFC').toLowerCase()).replace(/ch/g, 'c').replace(/sh/g, 's').replace(/ph|f/g, 'p').replace(/w/g, 'v').replace(/z/g, 'j').replace(/[^a-z0-9]|[aeiouyh]/g, '').replace(/(.)\1+/g, '$1')
function alike(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next }
  return 1 - row[b.length]! / Math.max(a.length, b.length, 1)
}

// Picks the pauses that split the sound into pieces as long as their sentences, and prefers long pauses.
function cuts(pauses: (readonly [number, number])[], sizes: number[], last: number): (readonly [number, number])[] | null {
  const rate = (last - pauses.reduce((t, [a, b]) => t + b - a, 0) * .8) / sizes.reduce((t, n) => t + n, 0), n = sizes.length
  let best: { cost: number; path: number[] }[] = [{ cost: 0, path: [-1] }]
  for (let i = 0; i < n; i++) {
    const next: typeof best = []
    for (const { cost, path } of best) for (let p = path.at(-1)! + 1; p <= pauses.length; p++) {
      const end = i === n - 1; if (end !== (p === pauses.length)) continue
      const from = path.at(-1)! < 0 ? 0 : pauses[path.at(-1)!]![1], to = end ? last : pauses[p]![0], off = (to - from) / (sizes[i]! * rate) - 1, total = cost + off * off - (end ? 0 : pauses[p]![1] - pauses[p]![0])
      const same = next.find(x => x.path.at(-1) === p); if (!same) next.push({ cost: total, path: [...path, p] }); else if (total < same.cost) { same.cost = total; same.path = [...path, p] }
    }
    best = next
  }
  return best[0] ? best[0].path.slice(1, -1).map(p => pauses[p]!) : null
}

const temp = await mkdtemp(join(tmpdir(), 'voice-')), had = new Set((await readdir(DIR)).map(f => f.replace('.mp3', ''))), all = fixedReplies(), wanted = new Set(all.map(clipName))
for (const old of had) if (!wanted.has(old)) await rm(join(DIR, `${old}.mp3`))
const hindi = new Set(all.filter((_, i) => i % 2)), missing = all.filter(t => !had.has(clipName(t)))
const batches = [false, true].flatMap(h => { const of = missing.filter(t => hindi.has(t) === h); return Array.from({ length: Math.ceil(of.length / PER_REQUEST) }, (_, i) => of.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST)) })
console.log(`${all.length} replies, ${missing.length} to record in ${batches.length} requests`)

await Promise.all(batches.slice(0, 3).map(async (lines, b) => {
  try {
    const sound = (await google(MODEL, { contents: [{ role: 'user', parts: [{ text: lines.map(plainSpeech).join(' <long pause>\n\n') }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } } })).find((p: any) => p.inlineData)
    const wav = join(temp, `${b}.wav`); await Bun.write(wav, Buffer.from(sound.inlineData.data, 'base64'))
    const pauses = [...run('ffmpeg', '-nostdin', '-i', wav, '-af', 'silencedetect=noise=-38dB:d=0.3', '-f', 'null', '-').matchAll(/silence_start: ([\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])] as const), last = Number(run('ffmpeg', '-nostdin', '-i', wav, '-f', 'null', '-').match(/Duration: 00:(\d+):([\d.]+)/)!.slice(1).reduce((t, n) => String(Number(t) * 60 + Number(n)), '0'))
    const gaps = cuts(pauses.filter(([from, to]) => from > .3 && to < last - .3), lines.map(t => plainSpeech(t).length), last)
    if (!gaps) return console.log(`batch ${b}: ${pauses.length} pauses for ${lines.length} lines, skipped`)
    await Promise.all(lines.map(async (text, i) => {
      const from = i ? gaps[i - 1]![1] - .08 : 0, to = gaps[i] ? gaps[i]![0] + .15 : 999, out = join(temp, `${b}-${i}.mp3`)
      run('ffmpeg', '-nostdin', '-loglevel', 'error', '-ss', String(from), '-to', String(to), '-i', wav, '-af', 'loudnorm=I=-18:TP=-2', '-ar', '24000', '-ac', '1', '-b:a', '48k', out)
      const heard = (await google('gemini-transcribe-1', { contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'audio/mp3', data: Buffer.from(await Bun.file(out).arrayBuffer()).toString('base64') } }] }] })).map((p: any) => p.text ?? '').join('')
      const same = alike(bones(heard), bones(plainSpeech(text)))
      console.log(`${same > .72 ? 'ok ' : 'BAD'} ${same.toFixed(2)} ${clipName(text)}
   text  ${text}
   heard ${heard}`)
      if (same > .72) await Bun.write(join(DIR, `${clipName(text)}.mp3`), Bun.file(out))
    }))
  } catch (e) { console.log(`batch ${b}:`, (e as Error).message) }
}))
await rm(temp, { recursive: true })
const made = (await readdir(DIR)).filter(f => f.endsWith('.mp3')).map(f => f.replace('.mp3', '')).sort()
await Bun.write('src/domain/clips.json', `${JSON.stringify(made)}\n`)
console.log(`${made.length} of ${all.length} recorded`)
