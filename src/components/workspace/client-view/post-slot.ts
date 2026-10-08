/**
 * ENG-1073 — when a post goes out, read from the client calendar endpoint.
 *
 * The calendar (`GET /api/w/[workspaceId]/calendar?from&to`) is built separately. Approvals and the
 * post screen only borrow its time slots, so this file types just the fields they read and answers
 * `null` on any failure: a missing time reads "Not scheduled yet", never an error.
 */

/** The calendar entry fields the Approvals list and the post screen use. Everything else is ignored. */
export interface CalendarEntryLite {
  contentOutputId: string | null
  /** ISO timestamp of the slot. */
  at: string
  status?: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000
/**
 * One week back (recently approved posts) to five weeks ahead (the planned ones): 42 days, the most
 * the calendar route accepts (`CLIENT_CALENDAR_MAX_RANGE_DAYS`); a longer window is a 400.
 */
const WINDOW_BACK_DAYS = 7
const WINDOW_AHEAD_DAYS = 35

function isEntry(value: unknown): value is CalendarEntryLite {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.at === 'string' && (v.contentOutputId === null || typeof v.contentOutputId === 'string')
}

/** The calendar entries around today, or null when the endpoint is missing, refuses or fails. */
export async function fetchCalendarEntries(
  workspaceId: string,
  now: Date = new Date(),
): Promise<CalendarEntryLite[] | null> {
  const from = new Date(now.getTime() - WINDOW_BACK_DAYS * DAY_MS).toISOString()
  const to = new Date(now.getTime() + WINDOW_AHEAD_DAYS * DAY_MS).toISOString()
  try {
    const res = await fetch(
      `/api/w/${workspaceId}/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    )
    if (!res.ok) return null
    const body = (await res.json().catch(() => null)) as { entries?: unknown } | null
    if (!body || !Array.isArray(body.entries)) return null
    return body.entries.filter(isEntry).map((entry) => ({
      contentOutputId: entry.contentOutputId,
      at: entry.at,
      status: typeof entry.status === 'string' ? entry.status : null,
    }))
  } catch {
    return null
  }
}

/** The slot of one post, or null when the calendar has none for it. */
export function slotFor(entries: CalendarEntryLite[] | null, contentOutputId: string): string | null {
  if (!entries) return null
  const entry = entries.find((e) => e.contentOutputId === contentOutputId)
  return entry && !Number.isNaN(Date.parse(entry.at)) ? entry.at : null
}

// Fixed names rather than `toLocaleDateString`: en-GB writes September as "Sept" on newer ICU, and
// the client view's dates must read the same in every browser ("Tue 13 Oct, 9:00").
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Tue 13 Oct", in the viewer's time zone. Empty for an unreadable date. */
export function formatDay(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** "Tue 13 Oct, 9:00", in the viewer's time zone. Empty for an unreadable date. */
export function formatSlot(iso: string | null | undefined): string {
  const day = formatDay(iso)
  if (!day || !iso) return ''
  const d = new Date(iso)
  return `${day}, ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}
