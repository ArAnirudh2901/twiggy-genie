import { createPublicKey, verify } from 'node:crypto'
import { AppError } from './errors'

export const PROOF = 'x-twiggy-proof'
const SHAPE = /^([\w-]{43})\.([\w-]{43})\.(\d{13})\.([\w-]{86})$/, DRIFT_MS = 120_000
export const signedText = (method: string, url: string, time: number | string) => { const { pathname, search } = new URL(url, 'http://twiggy'); return `${method.toUpperCase()}\n${pathname}${search}\n${time}` }

export function provenKey(request: Request, now = Date.now()): string | null {
  const [, x, y, time, mark] = SHAPE.exec(request.headers.get(PROOF) ?? '') ?? []
  if (!x || !y || !time || !mark) return null
  try {
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' })
    if (!verify('sha256', Buffer.from(signedText(request.method, request.url, time)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(mark, 'base64url'))) return null
  } catch { return null }
  if (Math.abs(now - Number(time)) > DRIFT_MS) throw new AppError('CLOCK', 'The clock on this device is wrong. Set it and try again.', { now })
  return `${x}.${y}`
}

const BROWSERS: [RegExp, string][] = [[/\bEdgA?\//, 'Edge'], [/\bOPR\//, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/\b(?:Firefox|FxiOS)\//, 'Firefox'], [/\b(?:Chrome|CriOS)\//, 'Chrome'], [/\bSafari\//, 'Safari']]
const SYSTEMS: [RegExp, string][] = [[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS X/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']]
export function deviceLabel(agent: string | null): string {
  const find = (list: [RegExp, string][]) => list.find(([r]) => r.test(agent ?? ''))?.[1]
  return `${find(BROWSERS) ?? 'A browser'} on ${find(SYSTEMS) ?? 'an unknown device'}`
}
export function deviceOf(request: Request): { key: string; label: string } {
  const key = provenKey(request)
  if (!key) throw new AppError('UNAUTHORISED', 'This browser could not prove itself. Reload the page and try again.')
  return { key, label: deviceLabel(request.headers.get('user-agent')) }
}
