/**
 * ENG-1311 · When a creation was made, in the viewer's local time: "Today, 15:20", "12 Oct" this year,
 * "3 Sep 2025" before that. `createdAtTitle` is the full date and time for the `title` attribute.
 */

// Fixed names: en-GB's short September is "Sept".
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

export function formatCreatedAt(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (sameDay(date, now)) return `Today, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`
  const day = date.getDate()
  const month = MONTHS[date.getMonth()]
  return date.getFullYear() === now.getFullYear() ? `${day} ${month}` : `${day} ${month} ${date.getFullYear()}`
}

export function createdAtTitle(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('en-GB', { dateStyle: 'full', timeStyle: 'short' })
}
