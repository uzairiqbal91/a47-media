/**
 * The one result a studio's submit handler returns (KTD12).
 *
 * Every studio used to answer "did that work?" differently — AI Videos returned a bare
 * `Promise<boolean>` and sent the reason to a toast, AI Images and AI Avatars returned
 * nothing usable at all. A bare boolean is enough to decide whether to close a sheet
 * and not enough to say why it stayed open, and on a phone the toast corner is exactly
 * where the on-screen keyboard and the tab bar both are. So the reason travels in the
 * return value, and the creation sheet renders it in the one place that cannot be
 * covered: inside itself.
 */
export type SubmitResult =
  | { accepted: true }
  /**
   * `detail` is the second line the desktop toast has always carried ("This generation
   * requires 40 credits."). It travels with the reason so the desktop toast can be
   * rebuilt from this result exactly as it was, rather than flattened into one line.
   */
  | { accepted: false; reason: string; detail?: string; code?: string }

export const submitAccepted = (): SubmitResult => ({ accepted: true })

export function submitRefused(reason: unknown, detail?: string, code?: string): SubmitResult {
  const message = typeof reason === 'string' ? reason.trim() : ''
  return {
    accepted: false,
    // A refusal with no reason is still a refusal — the sheet must stay open. Falling
    // back to `accepted: true` on an empty message would dismiss the sheet and lose it.
    reason: message || 'Something went wrong. Please try again.',
    ...(detail ? { detail } : {}),
    ...(code ? { code } : {}),
  }
}
