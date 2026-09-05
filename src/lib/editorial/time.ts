/**
 * ENG-531 (ENG-529 U1) — every clock question the daily routine asks, in one module.
 *
 * ── Why this is not inline in the crons ──
 * Vercel crons are UTC and are NOT serialised. The morning run, the 11:00 deadline sweep and the
 * slot-time publish sweep each have to turn "08:30 in Dubai" into an instant, and each of them runs
 * on a different schedule. Three copies of that arithmetic is how the card starts appearing at
 * 08:30 and its deadline lands at 10:00.
 *
 * ── Nothing here reads a clock of its own ──
 * Every function that needs "now" takes it as an argument (`recency-window.ts`'s discipline), so the
 * whole mapping is testable at fixed instants. The tests pin 08:29 / 08:30 / 09:00 Dubai against
 * real UTC instants for exactly that reason.
 *
 * ── The zone fallback ──
 * `Intl.DateTimeFormat` throws on an unknown zone, so every entry point resolves through
 * {@link resolveRoutineTimezone}, which falls back to UTC. The fallback is REPORTED rather than
 * hidden: `resolveRoutineTimezone` returns `{ timezone, fellBack }` so a caller that writes a plan
 * row can record that the day boundary it used was not the one the routine asked for. The
 * value-returning helpers cannot carry that flag, which is precisely why the reporting one is
 * exported alongside them.
 *
 * ── Two things this file deliberately does not own ──
 * Zone validation and `YYYY-MM-DD` formatting are `recency-window.ts`'s `resolveTimezone` and
 * `formatDateInTimezone`, imported below rather than re-implemented: a third copy of "is this zone
 * usable" is how the research window and the editorial day start disagreeing about what "today"
 * means for the same workspace. And `parseTimeOfDay` lives in `types.ts`, because the zod schema at
 * the API boundary is built from it — a boundary regex and a runtime parser that disagree let a
 * value pass validation and then resolve to nothing.
 *
 * No Node imports, no Supabase, no date library. `date-fns` and `luxon` are not dependencies of
 * this repo and this file must not make them one.
 */

import { DEFAULT_TIMEZONE, formatDateInTimezone, resolveTimezone } from '@/lib/ai/recency-window'

import {
  ROUTINE_DEFAULTS,
  parseTimeOfDay,
  timeOfDayToMs,
  type TimeOfDay,
} from './types'

export { parseTimeOfDay }
export type { TimeOfDay }

/** The fallback when a routine has no timezone or an unusable one. */
export const DEFAULT_ROUTINE_TIMEZONE = DEFAULT_TIMEZONE

/** How long after `morning_time` the morning window stays open. */
export const MORNING_WINDOW_MS = 30 * 60 * 1000

const MS_PER_MINUTE = 60 * 1000
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE

/**
 * The routine fields this module reads.
 *
 * Deliberately a narrow structural type, not `EditorialRoutine`: the setup interview (U7) needs to
 * preview a deadline for a routine that does not exist yet, and the card (U3) holds a projection
 * rather than the whole row. Anything with these keys works, the full row included.
 */
export interface RoutineTimeSettings {
  timezone?: string | null
  morning_time?: string | null
  deadline_time?: string | null
  slot_times?: readonly string[] | null
}

export interface ResolvedRoutineTimezone {
  /** The zone actually used — the routine's own, or `UTC`. */
  timezone: string
  /** True when the routine's zone was missing or unusable and UTC was substituted. */
  fellBack: boolean
  /** The zone as stored, for a message that names what was wrong. `null` when there was none. */
  requested: string | null
}

/**
 * Resolve a routine's IANA zone, falling back to UTC and SAYING SO.
 *
 * A THIN wrapper over `recency-window.ts`'s `resolveTimezone` — that function is the repo's one
 * answer to "is this zone usable", and this adds only the `fellBack` flag it has no use for. A UTC
 * day boundary is four hours early in the Gulf, so a silent fallback would move a client's whole
 * editorial day without anything on any screen changing; `claimPlanForDate` records the flag on the
 * plan's `context` when it fires.
 *
 * A routine whose zone genuinely IS `UTC` did not fall back: the flag compares the resolved zone to
 * what was asked for, not to the default.
 */
export function resolveRoutineTimezone(routine: RoutineTimeSettings): ResolvedRoutineTimezone {
  const requested = (routine?.timezone ?? '').trim() || null
  const timezone = resolveTimezone(requested)
  return { timezone, fellBack: requested === null || timezone !== requested, requested }
}

/** The wall-clock parts an instant shows in a zone. */
interface ZonedParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const PARTS_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>()

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = PARTS_FORMATTER_CACHE.get(timeZone)
  if (cached) return cached
  // `hourCycle: 'h23'` and not `hour12: false`: the latter renders midnight as hour 24 in some
  // ICU versions, which would put every 00:xx local instant on the previous day.
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  PARTS_FORMATTER_CACHE.set(timeZone, formatter)
  return formatter
}

function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = partsFormatter(timeZone).formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value ?? '0'
    const value = Number.parseInt(raw, 10)
    return Number.isFinite(value) ? value : 0
  }
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  }
}

/** The zone's offset from UTC, in milliseconds, AT a given instant (so DST is handled by lookup). */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const p = zonedParts(instant, timeZone)
  const asIfUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  // The formatted parts have no milliseconds, so the instant is floored to the second before the
  // subtraction. Without that floor an instant at .500 would report an offset 500 ms off true, and
  // every derived deadline would land half a second early.
  return asIfUtc - Math.floor(instant.getTime() / 1000) * 1000
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * A `YYYY-MM-DD` that is a REAL calendar date, as its UTC midnight.
 *
 * The round-trip is what makes it real: `Date.UTC(2026, 1, 30)` happily returns 2 March, so a
 * range check on the fields alone accepts `2026-02-30` and every derived deadline then lands two
 * days late with nothing failing. Comparing the constructed date's own UTC fields back against the
 * ones asked for is the only cheap way to reject it.
 */
function parsePlanDateUtc(planDate: string | null | undefined): number | null {
  const match = DATE_RE.exec((planDate ?? '').trim())
  if (!match) return null
  const year = Number.parseInt(match[1], 10)
  const month = Number.parseInt(match[2], 10)
  const day = Number.parseInt(match[3], 10)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null

  const utc = Date.UTC(year, month - 1, day)
  if (!Number.isFinite(utc)) return null

  const roundTrip = new Date(utc)
  if (
    roundTrip.getUTCFullYear() !== year ||
    roundTrip.getUTCMonth() !== month - 1 ||
    roundTrip.getUTCDate() !== day
  ) {
    return null
  }
  return utc
}

/**
 * The instant at which a wall-clock time on a local date occurs in a zone.
 *
 * The two-pass correction is the whole point. Guess that the wall time IS a UTC time, look up the
 * zone's offset AT that guess, shift by it, then look the offset up AGAIN at the shifted instant and
 * re-shift if it changed. One pass is wrong on the two days a year a DST transition falls between
 * the guess and the answer. Asia/Dubai has no DST at all, so its second pass is always a no-op —
 * which is exactly why it cannot be the only zone this is tested against.
 *
 * A wall time that does not exist (the spring-forward gap) resolves to the instant the clock jumps
 * to; an ambiguous one (the autumn repeat) resolves to the first occurrence. Both are the standard
 * choices and neither can arise for the home market.
 */
function zonedWallTimeToInstant(
  planDate: string,
  time: TimeOfDay,
  timeZone: string,
): Date | null {
  const midnightUtc = parsePlanDateUtc(planDate)
  if (midnightUtc === null) return null

  const asIfUtc = midnightUtc + timeOfDayToMs(time)

  const firstOffset = zoneOffsetMs(new Date(asIfUtc), timeZone)
  const firstGuess = asIfUtc - firstOffset
  const secondOffset = zoneOffsetMs(new Date(firstGuess), timeZone)
  return new Date(secondOffset === firstOffset ? firstGuess : asIfUtc - secondOffset)
}

/**
 * The local calendar date, in the routine's zone, that an instant falls on — `YYYY-MM-DD`.
 *
 * This is the plan's `plan_date` and the morning run's claim key. It must never be a UTC date: the
 * Gulf is four hours ahead, so a UTC "today" computed at 02:00 Dubai names yesterday.
 */
export function localDateFor(routine: RoutineTimeSettings, instant: Date): string {
  // `formatDateInTimezone` is `recency-window.ts`'s, not a second implementation: the research
  // window and the editorial day must agree about which calendar day a workspace is standing in.
  return formatDateInTimezone(instant, resolveRoutineTimezone(routine).timezone)
}

/**
 * The instant a plan's card stops being answerable — `deadline_time` on `planDate`, in the routine's
 * zone.
 *
 * Stamped onto `daily_plans.deadline_at` at claim time and read from there afterwards, so a routine
 * edited at 10:00 cannot move a card's deadline out from under a client who is looking at it.
 *
 * Returns `null` when the date or the time is unreadable. The caller must NOT substitute a guess:
 * an absent deadline means the sweep leaves the card alone, which is the safe direction — a wrong
 * deadline publishes unread.
 */
export function deadlineAtFor(routine: RoutineTimeSettings, planDate: string): Date | null {
  const { timezone } = resolveRoutineTimezone(routine)
  const time = parseTimeOfDay(routine?.deadline_time)
  if (!time) return null
  return zonedWallTimeToInstant(planDate, time, timezone)
}

/**
 * The instant a piece in a given slot publishes — `slotTime` on `planDate`, in the routine's zone.
 *
 * Post for Me's own `scheduled_at` is deliberately NOT used: our slot-time sweep is what keeps
 * "pausing the routine stops publishing" true. A post handed to the vendor with a schedule would go
 * out after a pause, because the pause is a row in our database and the vendor never sees it.
 */
export function slotAtFor(
  routine: RoutineTimeSettings,
  planDate: string,
  slotTime: string | null | undefined,
): Date | null {
  const { timezone } = resolveRoutineTimezone(routine)
  const time = parseTimeOfDay(slotTime)
  if (!time) return null
  return zonedWallTimeToInstant(planDate, time, timezone)
}

/**
 * Is `instant` inside this routine's morning window — `[morning_time, morning_time + 30 min)` local?
 *
 * Half-open on purpose. A cron that fires every minute must see exactly one continuous run of
 * `true`, and a closed upper bound would make 09:00 belong to both the 08:30 window and the next
 * thing that starts at 09:00. Thirty minutes rather than one, because the cron is a sweep with a
 * 285-second budget and a sequential loop: a single-minute window drops every routine that did not
 * get a turn in its own minute.
 *
 * The window never wraps past midnight — a `morning_time` of 23:50 gives a window that ends at
 * 23:59:59.999 rather than continuing into the next day, because a plan claimed after midnight
 * would carry the wrong `plan_date` and collide with tomorrow's claim.
 */
export function isMorningWindow(routine: RoutineTimeSettings, instant: Date): boolean {
  const { timezone } = resolveRoutineTimezone(routine)
  const time = parseTimeOfDay(routine?.morning_time)
  if (!time) return false

  const p = zonedParts(instant, timezone)
  const nowMs = timeOfDayToMs({ hour: p.hour, minute: p.minute, second: p.second })
  const startMs = timeOfDayToMs(time)
  const endMs = Math.min(startMs + MORNING_WINDOW_MS, MS_PER_DAY)
  return nowMs >= startMs && nowMs < endMs
}

/**
 * The MONDAY that starts the week containing `planDate` — `YYYY-MM-DD`.
 *
 * Monday-based because that is what `editorial_weekly_reviews.week_start` means and what its UNIQUE
 * claims. Note the mismatch this deliberately keeps: the weekly review is GENERATED on a Sunday, so
 * a Sunday's own week start is six days behind it, not the day itself. Getting that backwards would
 * make every Sunday open a new week containing one day.
 *
 * Computed in UTC from the date string alone — a calendar date has no zone, and re-deriving one
 * here would let two routines in different zones disagree about which Monday a date belongs to.
 */
export function weekStartFor(planDate: string): string | null {
  const utc = parsePlanDateUtc(planDate)
  if (utc === null) return null
  const asDate = new Date(utc)
  // getUTCDay: 0 = Sunday. Monday is 0 days back, Sunday is 6.
  const daysSinceMonday = (asDate.getUTCDay() + 6) % 7
  const monday = new Date(utc - daysSinceMonday * MS_PER_DAY)
  return monday.toISOString().slice(0, 10)
}

/**
 * `planDate` shifted by `days` — `YYYY-MM-DD`, and `null` for a date that is not real.
 *
 * ENG-539 (U8). The weekly review needs the six days after a Monday and the day after a Sunday, and
 * both are calendar arithmetic on a zone-free date. Done in UTC through the same
 * `parsePlanDateUtc` every other function here uses, because the obvious shortcut — building a
 * `Date` from the string and calling `setDate` — runs in the SERVER's zone and moves the day for
 * anyone west of Greenwich.
 */
export function addDaysToPlanDate(planDate: string, days: number): string | null {
  const utc = parsePlanDateUtc(planDate)
  if (utc === null || !Number.isFinite(days)) return null
  return new Date(utc + Math.trunc(days) * MS_PER_DAY).toISOString().slice(0, 10)
}

/**
 * The SUNDAY that closes the Monday-starting week beginning at `weekStart`.
 *
 * The pair to {@link weekStartFor}, and the reason it exists separately is that the week the review
 * reports is `[week_start, week_end]` INCLUSIVE — six days on, not seven. An exclusive end computed
 * at each call site is how one report counts Sunday twice and the next counts it never.
 */
export function weekEndFor(weekStart: string): string | null {
  return addDaysToPlanDate(weekStart, 6)
}

/**
 * `0` = Sunday … `6` = Saturday for a calendar date, or `null` when the date is not real.
 *
 * A calendar date has no zone, so this is deliberately NOT the same question as
 * "what weekday is it where this routine lives" — that one is `isWeekendInTz`, which takes an
 * instant. This one answers "is the local date the routine is standing in a Sunday", which is what
 * the weekly review's due check asks after {@link localDateFor} has already applied the zone.
 */
export function planDateWeekday(planDate: string): number | null {
  const utc = parsePlanDateUtc(planDate)
  if (utc === null) return null
  return new Date(utc).getUTCDay()
}

/**
 * Is it the weekend where this routine lives?
 *
 * SATURDAY AND SUNDAY. The UAE moved to a Saturday-Sunday weekend on 1 January 2022 — Friday is a
 * working day with a shortened afternoon. Anyone porting this from an older Gulf assumption will
 * reach for Friday-Saturday and quietly halve a client's Friday output.
 *
 * Read against the routine's own zone, so a routine in Asia/Dubai is on a weekend at 01:00 Saturday
 * local even though it is still Friday in UTC.
 */
export function isWeekendInTz(routine: RoutineTimeSettings, instant: Date): boolean {
  const { timezone } = resolveRoutineTimezone(routine)
  const day = weekdayIndexInTz(instant, timezone)
  return day === 0 || day === 6
}

/** 0 = Sunday … 6 = Saturday, as seen in `timeZone`. The `scheduler.ts:29-42` map. */
function weekdayIndexInTz(instant: Date, timeZone: string): number {
  try {
    const dayStr = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone }).format(instant)
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
    return map[dayStr] ?? instant.getUTCDay()
  } catch {
    return instant.getUTCDay()
  }
}

/**
 * How many pieces this routine may propose on the day `instant` falls in.
 *
 * The weekend number is a separate column rather than a multiplier because D13 makes volume a
 * CAPACITY limit: a smaller weekend is a statement about who is available, not about what is worth
 * covering.
 */
export function maxPiecesForDay(
  routine: RoutineTimeSettings & { max_pieces?: number | null; weekend_max_pieces?: number | null },
  instant: Date,
): number {
  const weekday = routine.max_pieces ?? ROUTINE_DEFAULTS.max_pieces
  if (!isWeekendInTz(routine, instant)) return weekday
  const weekend = routine.weekend_max_pieces
  return typeof weekend === 'number' ? weekend : weekday
}
