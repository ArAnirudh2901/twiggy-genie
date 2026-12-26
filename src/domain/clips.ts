import recorded from './clips.json'

export function clipName(text: string): string { let h = 0x811c9dc5; for (const b of new TextEncoder().encode(text)) h = Math.imul(h ^ b, 0x01000193) >>> 0; return h.toString(36) }
const have = new Set<string>(recorded)
export const clipFor = (text: string): string | null => { const name = clipName(text.trim()); return have.has(name) ? `/voice/${name}.mp3` : null }
