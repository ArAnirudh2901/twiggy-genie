import { lookup } from 'node:dns'
import { request } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { log } from './log'

/**
 * Some apps identify themselves with a web address where they publish their name and return addresses, instead of registering.
 * Anyone can put any address there, so this only ever reaches public web servers, follows no redirect, and reads little.
 */
const MOST_BYTES = 20_000, WAIT_MS = 4000, MINUTE = 60_000, MOST_KEPT = 500
const inside = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4')
export const isPublic = (ip: string) => isIP(ip) === 4 && !inside.check(ip, 'ipv4')

export function isDocument(id: string): boolean {
  if (!id.startsWith('https://') || id.length > 300 || /[\s\\#?\u0000-\u001f]/.test(id) || !URL.canParse(id)) return false
  const u = new URL(id)
  // A name that ends in letters is never an IP address, in any of the ways to write one.
  return u.href === id && !u.username && !u.password && !u.port && u.pathname.length > 1 && /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(u.hostname) && !/\.(local|internal|localhost|lan|home|arpa)$/.test(u.hostname)
}
/** The check sits inside the connection itself, so a name cannot point somewhere else between the check and the call. */
const publicOnly: LookupFunction = (host, options, done) => lookup(host, { family: 4, all: true }, (e, found) => {
  if (e || !found.length || !found.every(a => isPublic(a.address))) return done(e ?? new Error('not a public address'), '', 4)
  if (options.all) done(null, found); else done(null, found[0]!.address, 4)
})
const fetchText = (url: string) => new Promise<{ text: string; keepMs: number }>((ok, no) => {
  const call = request(url, { family: 4, lookup: publicOnly, signal: AbortSignal.timeout(WAIT_MS), headers: { accept: 'application/json', 'user-agent': 'food-ordering-demo' } }, res => {
    if (res.statusCode !== 200) { res.destroy(); return no(new Error(`status ${res.statusCode}`)) }
    const parts: Buffer[] = []; let size = 0
    res.on('data', (b: Buffer) => { size += b.length; if (size > MOST_BYTES) res.destroy(new Error('too long')); else parts.push(b) })
    res.on('error', no).on('end', () => { const s = Number(/max-age=(\d+)/.exec(res.headers['cache-control'] ?? '')?.[1] ?? 0); ok({ text: Buffer.concat(parts).toString(), keepMs: Math.min(Math.max(s * 1000, 5 * MINUTE), 1440 * MINUTE) }) })
  })
  call.on('error', no).end()
})
/** Replaced in tests, which never go online. */
export const web = { fetchText }
const kept = new Map<string, { until: number; body: unknown }>()
/** What the app published there, or null. The caller checks what it says. */
export async function readDocument(url: string, now = Date.now()): Promise<unknown> {
  const had = kept.get(url)
  if (had && had.until > now) return had.body
  try {
    const { text, keepMs } = await web.fetchText(url), body: unknown = JSON.parse(text)
    if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value!)
    kept.set(url, { until: now + keepMs, body })
    return body
  } catch (e) { log('warn', 'app document not read', { host: new URL(url).hostname }, e); return null }
}
