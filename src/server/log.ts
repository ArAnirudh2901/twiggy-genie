import { AsyncLocalStorage } from 'node:async_hooks'

const scope = new AsyncLocalStorage<string>()
export const requestId = () => scope.getStore()
export const withRequestId = <T>(id: string, work: () => T) => scope.run(id, work)

/** A failed query carries its values, and those can be an address or an email. Only the reason is logged. */
function reason(e: unknown) {
  const { name, code, message, stack } = ((e as Error)?.cause ?? e) as Error & { code?: string }
  return { name, code, message: String(message ?? e).slice(0, 300), at: stack?.split('\n').find(l => l.includes('/src/') || l.includes('/server/'))?.trim() }
}
/** One JSON line per event, joined by request id. Never pass message text, names, addresses or tokens. */
export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}, error?: unknown) {
  console[level](JSON.stringify({ level, event, request_id: requestId(), ...fields, ...(error === undefined ? {} : { error: reason(error) }) }))
}
