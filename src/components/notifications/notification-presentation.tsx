import type { Notification, NotificationPreview } from '@/types/database'

/**
 * ENG-533 (ENG-529 U3) — how a notification is drawn and where it goes, in ONE module.
 *
 * ─── Why this exists ───
 *
 * `NotificationBell` and `/dashboard/notifications` each carried their own `getNotificationIcon`,
 * identical apart from the pixel size, and neither read `preview_data.href` at all. The morning
 * card's whole delivery channel is that link: D7 says the card is in-product only — no WhatsApp, no
 * email — so the bell is the single thing standing between "the agent proposed three pieces" and a
 * client who has not opened the app. A link stored on the row and rendered by nothing is the same
 * dead exit `?prompt=first-piece` was.
 *
 * Two copies would have meant fixing that in one place and shipping the other still dead, so the
 * href resolver and the icon vocabulary live here and both surfaces import them.
 *
 * ─── The href is validated, not trusted ───
 *
 * `preview_data` is jsonb written by several producers. {@link notificationHref} accepts only a
 * SAME-ORIGIN ABSOLUTE PATH: it must start with a single `/`, and `//evil.example` is refused
 * because a browser reads a protocol-relative URL as another origin. A notification is a thing a
 * client taps without reading, which is exactly why the destination is checked here rather than
 * assumed to be ours.
 */

/** Icon tones, so the two surfaces cannot disagree about what colour a type is. */
export type NotificationTone = 'positive' | 'negative' | 'attention' | 'neutral'

/**
 * The four ENG-529 types, plus the three that already existed.
 *
 * `morning_card_held` is `attention` rather than `negative` on purpose: a held piece is not a
 * failure and not a cancellation — it is a piece waiting for a person to say yes, and a red cross
 * beside it would tell a client something went wrong when the safeguard worked.
 */
export function notificationTone(type: string): NotificationTone {
  switch (type) {
    case 'automation_complete':
    case 'morning_card_confirmed':
      return 'positive'
    case 'automation_failed':
      return 'negative'
    case 'morning_card_ready':
    case 'morning_card_held':
      return 'attention'
    case 'weekly_review_ready':
    default:
      return 'neutral'
  }
}

const TONE_CLASSES: Record<NotificationTone, { wrap: string; stroke: string }> = {
  positive: { wrap: 'bg-success/[0.08]', stroke: 'text-success' },
  negative: { wrap: 'bg-destructive/10', stroke: 'text-destructive' },
  attention: { wrap: 'bg-warning/[0.08]', stroke: 'text-warning' },
  neutral: { wrap: 'bg-muted', stroke: 'text-muted-foreground' },
}

/** One `d` per tone: a tick, a cross, a bell-with-clock, and the existing information circle. */
const TONE_PATHS: Record<NotificationTone, string> = {
  positive: 'M5 13l4 4L19 7',
  negative: 'M6 18L18 6M6 6l12 12',
  attention: 'M12 8v4l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z',
  neutral: 'M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
}

/**
 * The icon, at whichever size the surface draws it.
 *
 * The bell renders 8/4 and the full page 10/5; the vocabulary is the same, so only the numbers are
 * a parameter. Replacing two hand-written switch statements with one keeps a new type from getting
 * an icon in the dropdown and the default circle on the page it links to.
 */
export function NotificationIcon({ type, size = 'sm' }: { type: string; size?: 'sm' | 'lg' }) {
  const tone = notificationTone(type)
  const { wrap, stroke } = TONE_CLASSES[tone]
  const box = size === 'lg' ? 'w-10 h-10' : 'w-8 h-8'
  const glyph = size === 'lg' ? 'w-5 h-5' : 'w-4 h-4'

  return (
    <div className={`${box} ${wrap} rounded-full flex items-center justify-center flex-shrink-0`}>
      <svg className={`${glyph} ${stroke}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={TONE_PATHS[tone]} />
      </svg>
    </div>
  )
}

/**
 * The in-product destination a notification points at, or `null`.
 *
 * ⚠ Same-origin absolute paths ONLY. `//host`, `https://host`, `javascript:` and a bare relative
 * path are all refused: the first two navigate away from the app, the third is an XSS vector in a
 * link a client taps without reading, and the fourth resolves against whatever page happens to be
 * open. A refused href renders as no link, which is what every pre-ENG-529 notification already is.
 */
export function notificationHref(
  notification: Pick<Notification, 'preview_data'> | { preview_data?: NotificationPreview | null },
): string | null {
  const raw = notification.preview_data?.href
  if (typeof raw !== 'string') return null
  const href = raw.trim()
  if (!href.startsWith('/')) return null
  if (href.startsWith('//')) return null
  if (href.length > 2000) return null
  return href
}
