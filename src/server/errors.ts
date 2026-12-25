export type ErrorCode =
  | 'UNAUTHORISED' | 'RATE_LIMITED' | 'BUSY' | 'TOO_LARGE' | 'INVALID_INPUT' | 'EMAIL_TAKEN' | 'BAD_LOGIN' | 'NOT_FOUND' | 'ALLERGEN' | 'DIET' | 'RESTAURANT_CLOSED' | 'OUT_OF_DELIVERY_AREA'
  | 'DIFFERENT_RESTAURANT' | 'QUANTITY_LIMIT' | 'OVER_LIMIT' | 'CART_EMPTY' | 'CONFIRMATION_INVALID' | 'CONFIRMATION_EXPIRED' | 'CONFIRMATION_USED' | 'CART_CHANGED' | 'OFFER_INVALID' | 'KITCHEN' | 'TOO_LATE' | 'CONFLICT' | 'UNAVAILABLE' | 'CHAT_GONE' | 'ADDRESS_NEEDED' | 'CLOCK' | 'REFUSED' | 'PASSKEY'
const STATUS: Partial<Record<ErrorCode, number>> = { UNAUTHORISED: 401, BAD_LOGIN: 401, RATE_LIMITED: 429, NOT_FOUND: 404, INVALID_INPUT: 400, EMAIL_TAKEN: 409, UNAVAILABLE: 503, BUSY: 409, TOO_LARGE: 413, CHAT_GONE: 410, CLOCK: 401, PASSKEY: 403 }
/** An expected refusal. The message is safe to show to a user or a model. */
export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: Record<string, unknown> = {}) { super(message) }
  get status() { return STATUS[this.code] ?? 422 }
}
