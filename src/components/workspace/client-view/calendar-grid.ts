/**
 * Pure date helpers for the client calendar (ENG-1073). Everything is in the viewer's LOCAL time:
 * weeks start on Monday, and a day is keyed `YYYY-MM-DD` by its local date.
 */

export type CalendarView = 'week' | 'month'

export interface MonthCell {
  date: Date
  key: string
  inMonth: boolean
}

/** Local midnight of `date`. */
export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** Calendar-day arithmetic (DST-safe: it moves the date, not a number of milliseconds). */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

/** 0 = Monday … 6 = Sunday. */
export function mondayIndex(date: Date): number {
  return (date.getDay() + 6) % 7
}

/** Local midnight of the Monday on or before `date`. */
export function startOfWeek(date: Date): Date {
  return addDays(startOfDay(date), -mondayIndex(date))
}

export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

/** The seven days (Monday first) of the week holding `date`. */
export function weekDays(date: Date): Date[] {
  const monday = startOfWeek(date)
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

/** Whole weeks, Monday to Sunday, covering the month holding `date`. 28 to 42 cells. */
export function monthGrid(date: Date): MonthCell[] {
  const first = startOfMonth(date)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0)
  const cells = Math.ceil((mondayIndex(first) + last.getDate()) / 7) * 7
  const start = startOfWeek(first)
  return Array.from({ length: cells }, (_, i) => {
    const day = addDays(start, i)
    return { date: day, key: dayKey(day), inMonth: day.getMonth() === first.getMonth() }
  })
}

/** `YYYY-MM-DD` of the LOCAL date (not `toISOString`, which is the UTC date). */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** A real `YYYY-MM-DD` as local midnight, or null (`2026-02-30` is null, not 2 March). */
export function parseDayKey(value: string | null | undefined): Date | null {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

export function parseView(value: string | null | undefined): CalendarView {
  return value === 'month' ? 'month' : 'week'
}

/**
 * The window to fetch for a view: the week (7 days) or the calendar month (28 to 31 days), `to`
 * exclusive. Days outside the month show dimmed and empty, so they are not fetched.
 */
export function rangeFor(view: CalendarView, anchor: Date): { from: Date; to: Date } {
  if (view === 'month') {
    const from = startOfMonth(anchor)
    return { from, to: new Date(from.getFullYear(), from.getMonth() + 1, 1) }
  }
  const from = startOfWeek(anchor)
  return { from, to: addDays(from, 7) }
}

/** The anchor one week or one month away. A month step lands on the 1st, so 31 Jan never skips February. */
export function shiftAnchor(view: CalendarView, anchor: Date, step: number): Date {
  if (view === 'month') return new Date(anchor.getFullYear(), anchor.getMonth() + step, 1)
  return addDays(startOfWeek(anchor), 7 * step)
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** `5 to 11 Oct`, or `28 Sep to 4 Oct` across a month. */
export function weekLabel(days: readonly Date[], locale?: string): string {
  const first = days[0]
  const last = days[days.length - 1]
  const month = new Intl.DateTimeFormat(locale, { month: 'short' })
  const firstPart = first.getMonth() === last.getMonth() ? `${first.getDate()}` : `${first.getDate()} ${month.format(first)}`
  return `${firstPart} to ${last.getDate()} ${month.format(last)}`
}

/** `October 2026`. */
export function monthLabel(date: Date, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(date)
}

/** `9:00`, 24-hour, as the prototype shows it. */
export function timeLabel(date: Date): string {
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** `13:00` → `13:00`, `09:00` → `9:00`. */
export function slotLabel(time: string): string {
  return time.replace(/^0(\d)/, '$1')
}

/** Groups items by the local day of `at`. */
export function groupByDay<T extends { at: string }>(items: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const at = new Date(item.at)
    if (Number.isNaN(at.getTime())) continue
    const key = dayKey(at)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}
