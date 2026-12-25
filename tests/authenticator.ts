import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { SITE } from '@/site'
import type { Ceremony, MadeAnswer, SignedAnswer } from '@/server/passkeys'

/** What a dishonest page, browser or app could change in an answer. */
export interface Twist { origin?: string; type?: string; rp?: string; flags?: number; challenge?: string; counter?: number; crossOrigin?: boolean; key?: KeyObject; id?: string }
const KINDS = { ec: () => generateKeyPairSync('ec', { namedCurve: 'P-256' }), rsa: () => generateKeyPairSync('rsa', { modulusLength: 2048 }), p384: () => generateKeyPairSync('ec', { namedCurve: 'P-384' }), weak: () => generateKeyPairSync('rsa', { modulusLength: 1024 }), ed: () => generateKeyPairSync('ed25519') }
/** A passkey in software. It answers the way a phone does, without the finger. */
export class Device {
  readonly raw = randomBytes(32)
  readonly id = this.raw.toString('base64url')
  uses = 0
  readonly keys: { privateKey: KeyObject; publicKey: KeyObject }
  constructor(kind: keyof typeof KINDS = 'ec', private counts = false) { this.keys = KINDS[kind]() }
  private client = (type: string, c: Pick<Ceremony, 'challenge'>, t: Twist) => Buffer.from(JSON.stringify({ type: t.type ?? type, challenge: t.challenge ?? c.challenge, origin: t.origin ?? SITE, crossOrigin: t.crossOrigin ?? false }))
  private data(flags: number, c: Pick<Ceremony, 'rp'>, t: Twist, more = Buffer.alloc(0)) {
    const n = Buffer.alloc(4); n.writeUInt32BE(t.counter ?? (this.counts ? ++this.uses : 0))
    return Buffer.concat([createHash('sha256').update(t.rp ?? c.rp).digest(), Buffer.from([t.flags ?? flags]), n, more])
  }
  make(c: Pick<Ceremony, 'challenge' | 'rp'>, t: Twist = {}): MadeAnswer {
    const size = Buffer.alloc(2); size.writeUInt16BE(this.raw.length)
    return { id: t.id ?? this.id, client: this.client('webauthn.create', c, t).toString('base64url'), data: this.data(0x45, c, t, Buffer.concat([Buffer.alloc(16), size, this.raw, randomBytes(77)])).toString('base64url'), key: this.keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') }
  }
  sign(c: Pick<Ceremony, 'challenge' | 'rp'>, t: Twist = {}): SignedAnswer {
    const client = this.client('webauthn.get', c, t), data = this.data(0x05, c, t), signature = sign('sha256', Buffer.concat([data, createHash('sha256').update(client).digest()]), t.key ?? this.keys.privateKey)
    return { id: t.id ?? this.id, client: client.toString('base64url'), data: data.toString('base64url'), signature: signature.toString('base64url') }
  }
}
/** The proof an honest page sends with a yes. The first time the device makes its passkey, later it signs. */
export const proofFor = (ask: Ceremony | null, d: Device): object => (!ask ? {} : ask.keys.length ? { signed: d.sign(ask) } : { made: d.make(ask) })
