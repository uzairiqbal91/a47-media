// The "Do this with my company" popup on the Mission Control demo asks for one thing: a phone number.
// Shared by the popup (to check as you type) and the server action (to check again before saving).

export const LEAD_COUNTRIES = [
  { dial: '971', label: 'United Arab Emirates', flag: '🇦🇪' },
  { dial: '966', label: 'Saudi Arabia', flag: '🇸🇦' },
  { dial: '974', label: 'Qatar', flag: '🇶🇦' },
  { dial: '965', label: 'Kuwait', flag: '🇰🇼' },
  { dial: '973', label: 'Bahrain', flag: '🇧🇭' },
  { dial: '968', label: 'Oman', flag: '🇴🇲' },
  { dial: '65', label: 'Singapore', flag: '🇸🇬' },
  { dial: '60', label: 'Malaysia', flag: '🇲🇾' },
  { dial: '91', label: 'India', flag: '🇮🇳' },
  { dial: '44', label: 'United Kingdom', flag: '🇬🇧' },
  { dial: '1', label: 'United States / Canada', flag: '🇺🇸' },
] as const

export const DEFAULT_LEAD_DIAL = '971'

/** Which button opened the popup. */
export type LeadPlacement = 'header' | 'hero' | 'close'
export const LEAD_PLACEMENTS: readonly LeadPlacement[] = ['header', 'hero', 'close']

export type LeadPhoneError = 'empty' | 'short' | 'long'

/**
 * Turns the country code and what the visitor typed into E.164 (`+971501234567`).
 * Spaces, dashes, dots and brackets are ignored, and one leading 0 (the local trunk prefix,
 * as in "050 123 4567") is dropped. Returns the reason when it can't be a real number.
 */
export function toE164(dial: string, national: string): { ok: true; e164: string } | { ok: false; error: LeadPhoneError } {
  const country = LEAD_COUNTRIES.find((c) => c.dial === dial)
  let digits = national.replace(/[\s\-.()]/g, '')
  if (!digits) return { ok: false, error: 'empty' }
  if (!/^\d+$/.test(digits)) return { ok: false, error: 'short' }
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (!country || digits.length < 6) return { ok: false, error: 'short' }
  const e164 = `+${country.dial}${digits}`
  if (e164.length - 1 > 15) return { ok: false, error: 'long' }
  return { ok: true, e164 }
}

export const LEAD_PHONE_MESSAGES: Record<LeadPhoneError, string> = {
  empty: 'Add your phone number.',
  short: 'Check the number. It looks too short.',
  long: 'Check the number. It looks too long.',
}

/** Splits a saved number (`+971501234567`) back into the picker's country code and the rest. */
export function splitE164(phone: string | null | undefined): { dial: string; national: string } {
  const value = (phone ?? '').trim()
  if (!value.startsWith('+')) return { dial: DEFAULT_LEAD_DIAL, national: value }
  const digits = value.slice(1).replace(/\D/g, '')
  const match = [...LEAD_COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => digits.startsWith(c.dial))
  return match ? { dial: match.dial, national: digits.slice(match.dial.length) } : { dial: DEFAULT_LEAD_DIAL, national: value }
}

/** Who opened the popup. Signed-out visitors are sent to sign up (or log in) first. */
export type LeadViewer =
  | { signedIn: false; preview?: boolean }
  | { signedIn: true; email: string | null; phone: string | null; preview?: boolean }

/** Where sign-up / log-in send the visitor back to: the demo, with the popup open again. */
export function leadReturnPath(placement: LeadPlacement): string {
  return `/mission-control/demo?lead=${placement}`
}
