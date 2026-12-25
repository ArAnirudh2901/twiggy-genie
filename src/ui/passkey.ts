import type { Ceremony, MadeAnswer, SignedAnswer } from '@/server/passkeys'

const bytes = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))
const text = (b: ArrayBuffer) => btoa(Array.from(new Uint8Array(b), c => String.fromCharCode(c)).join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
export const canPasskey = () => typeof PublicKeyCredential !== 'undefined' && !!navigator.credentials
/** What the browser says when it goes wrong, in words that help. */
function plain(e: unknown): Error {
  const name = (e as Error)?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return new Error('The passkey was not confirmed, so nothing happened. Try again.')
  if (name === 'InvalidStateError') return new Error('This device already has a passkey for Twiggy.')
  if (name === 'NotSupportedError' || name === 'ConstraintError') return new Error('This device has no screen lock that passkeys can use. Set one up, or use your phone.')
  return new Error('The passkey did not work in this browser. Try another browser or your phone.')
}
const wait = 120_000
/** Must be called straight from a press, because Safari shows the prompt only then. */
export async function signWith(c: Ceremony): Promise<SignedAnswer> {
  try {
    const k = (await navigator.credentials.get({ publicKey: { challenge: bytes(c.challenge), rpId: c.rp, allowCredentials: c.keys.map(id => ({ type: 'public-key', id: bytes(id) })), userVerification: 'required', timeout: wait } })) as PublicKeyCredential, r = k.response as AuthenticatorAssertionResponse
    return { id: text(k.rawId), client: text(r.clientDataJSON), data: text(r.authenticatorData), signature: text(r.signature) }
  } catch (e) { throw plain(e) }
}
export async function makeWith(c: Ceremony): Promise<MadeAnswer> {
  let k: PublicKeyCredential
  try {
    k = (await navigator.credentials.create({ publicKey: { challenge: bytes(c.challenge), rp: { id: c.rp, name: 'Twiggy Genie' }, user: { id: bytes(c.user.id), name: c.user.name, displayName: c.user.name }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], excludeCredentials: c.keys.map(id => ({ type: 'public-key', id: bytes(id) })), authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, attestation: 'none', timeout: wait } })) as PublicKeyCredential
  } catch (e) { throw plain(e) }
  const r = k.response as AuthenticatorAttestationResponse, key = r.getPublicKey?.(), data = r.getAuthenticatorData?.()
  if (!key || !data) throw new Error('This browser is too old for passkeys. Update it, or use another one.')
  return { id: text(k.rawId), client: text(r.clientDataJSON), data: text(data), key: text(key) }
}
