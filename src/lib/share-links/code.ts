import { randomBytes } from 'node:crypto'

/** ENG-2465: 128 random bits, base64url, so 22 characters. The only thing a visitor ever sends. */
export function newShareCode(): string {
  return randomBytes(16).toString('base64url')
}

const SHARE_CODE = /^[A-Za-z0-9_-]{22}$/

/** Anything else is refused before the database is asked. */
export function isShareCode(value: unknown): value is string {
  return typeof value === 'string' && SHARE_CODE.test(value)
}

/** The visitor page (ENG-1203 step 2). */
export function sharePath(code: string): string {
  return `/s/${code}`
}
