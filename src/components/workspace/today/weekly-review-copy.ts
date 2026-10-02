import type { WeeklyReviewPiece, WeeklyReviewReport, WeeklyReviewWindow } from '@/lib/editorial/types'

import {
  bucketLabel,
  readAudienceRegion,
  formatLabel,
  HELD_REASON_SENTENCES,
  planDateShort,
  rejectionGateLabel,
} from './today-copy'

/**
 * ENG-539 (ENG-529 U8) — every word the weekly review says, in one pure module.
 *
 * ─── Why a report and not a dashboard ───
 *
 * The Mobbin reference is Life Reset's weekly screen: ONE number the size of the page, one plain
 * sentence under it, and everything else in prose below. The anti-pattern is a grid of stat tiles
 * (GO Club's trend sheet), where twenty numbers of equal weight leave the reader to work out which
 * one they were supposed to care about. Here they were supposed to care about exactly one:
 * how many days went out without anyone looking. Everything else is context for that number, so
 * everything else is a sentence.
 *
 * ─── The denominator is stated, always ───
 *
 * "3 of 7 days" is ambiguous — seven calendar days, or seven days that produced something? A day
 * with no card did not go out unread; it did not go out at all. So the number is always phrased
 * against the days that WENT OUT, in the sentence itself, where it cannot be misread.
 *
 * ─── Cumulative is never optional ───
 *
 * The playbook's rule is "never change strategy on one week of data, three weeks minimum". A screen
 * that prints one week and nothing else is how a team talks itself into a change on one bad
 * Tuesday, so {@link cumulativeSentence} is rendered directly beneath the headline number and not
 * behind a toggle.
 *
 * ─── Nothing here invents a number ───
 *
 * Reach does not exist (Post for Me exposes no analytics) and the report says so in its own words,
 * which this module PRINTS rather than paraphrases. Same for "best and worst". A sentence written
 * here that guessed at either would be a number with no measurement behind it.
 */

// ─── Small shared shapes ─────────────────────────────────────────────────────────────────────────

/** The one number, and the sentence that gives it its meaning. */
export interface WeeklyLead {
  /** What goes in the big type. A bare integer, or `—` when there is nothing to count. */
  value: string
  /** The sentence under it. Always names the denominator. */
  caption: string
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

/** "12 August 2026" from a `YYYY-MM-DD`, formatted from its parts so no zone can shift the day. */
export function longDate(planDate: string | null | undefined): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(planDate ?? '')
  if (!parts) return planDate ?? ''
  const date = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])))
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

/** "Mon 31 Aug – Sun 6 Sep". Reuses the history strip's date format, so one page has one date style. */
export function weekHeading(weekStart: string | null, weekEnd: string | null): string {
  if (!weekStart) return 'Weekly review'
  if (!weekEnd) return planDateShort(weekStart)
  return `${planDateShort(weekStart)} – ${planDateShort(weekEnd)}`
}

/** "about 40 minutes" / "about 2 hours" / "about 3 hours 20 minutes". */
export function minutesPhrase(minutes: number | null | undefined): string | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) return null
  const rounded = Math.round(minutes)
  if (rounded < 1) return 'under a minute'
  if (rounded < 60) return `about ${rounded} ${plural(rounded, 'minute', 'minutes')}`
  const hours = Math.floor(rounded / 60)
  const rest = rounded % 60
  const hourPart = `${hours} ${plural(hours, 'hour', 'hours')}`
  if (rest === 0) return `about ${hourPart}`
  return `about ${hourPart} ${rest} ${plural(rest, 'minute', 'minutes')}`
}

// ─── The one number ──────────────────────────────────────────────────────────────────────────────

/**
 * The headline: how many of the days that went out, went out unread.
 *
 * `days_confirmed_by_silence` over the days that were confirmed AT ALL. Not over seven: a day the
 * routine never planned, or a thin day with nothing on it, did not go out unread — and counting it
 * in the denominator would quietly flatter the number every time the newsroom had a quiet week.
 */
export function unreadLead(week: WeeklyReviewWindow): WeeklyLead {
  const wentOut = week.days_confirmed_by_human + week.days_confirmed_by_silence

  if (wentOut === 0) {
    return {
      value: '0',
      caption:
        week.days_planned === 0
          ? 'days went out last week — the routine planned nothing at all.'
          : `days went out last week, out of ${week.days_planned} ${plural(week.days_planned, 'day', 'days')} planned.`,
    }
  }

  if (week.days_confirmed_by_silence === 0) {
    return {
      value: '0',
      caption: `of the ${wentOut} ${plural(wentOut, 'day', 'days')} that went out went out without anyone looking. Someone answered every card.`,
    }
  }

  return {
    value: String(week.days_confirmed_by_silence),
    caption: `of the ${wentOut} ${plural(wentOut, 'day', 'days')} that went out went out without anyone looking.`,
  }
}

/**
 * The cumulative line, printed directly under the headline.
 *
 * One week is never enough to act on — that is the playbook's rule, not a preference — so this
 * sentence is not optional and not collapsed behind a control.
 */
export function cumulativeSentence(
  cumulative: WeeklyReviewWindow,
  startedOn: string | null | undefined,
): string {
  const wentOut = cumulative.days_confirmed_by_human + cumulative.days_confirmed_by_silence
  const since = startedOn ? `Since ${longDate(startedOn)}` : 'Since this routine started'

  if (wentOut === 0) {
    return `${since}, nothing has gone out yet. One week on its own is never enough to change anything on — three is the minimum.`
  }

  const unread = cumulative.days_confirmed_by_silence
  const publishedPart = `${cumulative.pieces_published} ${plural(cumulative.pieces_published, 'piece has', 'pieces have')} been published`
  const unreadPart =
    unread === 0
      ? 'someone has looked at every one of them'
      : `${unread} of them went out without anyone looking`

  const truncated = cumulative.truncated
    ? ' (counted from the last two years of cards — anything older is not included).'
    : '.'

  return `${since}: ${wentOut} ${plural(wentOut, 'day has', 'days have')} gone out and ${unreadPart}. ${publishedPart}${truncated}`
}

// ─── What ran ────────────────────────────────────────────────────────────────────────────────────

/** "Seven days were planned, five cards went out, one was a quiet day and one morning run broke." */
export function whatRanSentence(week: WeeklyReviewWindow): string {
  if (week.days_planned === 0) {
    return 'The routine did not plan a day last week. Nothing ran, so there is nothing to report.'
  }

  const parts: string[] = [
    `${week.days_planned} ${plural(week.days_planned, 'day was', 'days were')} planned`,
  ]
  const wentOut = week.days_confirmed_by_human + week.days_confirmed_by_silence
  if (wentOut > 0) parts.push(`${wentOut} went out`)
  if (week.days_empty > 0) {
    parts.push(`${week.days_empty} had nothing worth posting`)
  }
  if (week.days_failed > 0) {
    parts.push(`${week.days_failed} ${plural(week.days_failed, 'morning run broke', 'morning runs broke')}`)
  }
  if (week.days_unconfirmed > 0) {
    parts.push(`${week.days_unconfirmed} ${plural(week.days_unconfirmed, 'is', 'are')} still waiting on an answer`)
  }
  return `${parts.join(', ')}.`
}

/** "When someone did answer, they took about 40 minutes." Null when nobody ever did. */
export function answerSpeedSentence(week: WeeklyReviewWindow): string | null {
  const phrase = minutesPhrase(week.median_minutes_to_confirm)
  if (!phrase || week.days_confirmed_by_human === 0) return null
  return `When someone answered, they took ${phrase} — that is the middle of ${week.days_confirmed_by_human} ${plural(week.days_confirmed_by_human, 'answer', 'answers')}, not the average, so one forgotten tab does not move it.`
}

/** "Twelve pieces were lined up: nine went out, two are held and one failed." */
export function piecesSentence(week: WeeklyReviewWindow): string {
  if (week.pieces_planned === 0) return 'No pieces were lined up last week.'

  const parts: string[] = []
  if (week.pieces_published > 0) parts.push(`${week.pieces_published} went out`)
  if (week.pieces_held > 0) parts.push(`${week.pieces_held} ${plural(week.pieces_held, 'is', 'are')} held`)
  if (week.pieces_failed > 0) parts.push(`${week.pieces_failed} failed`)
  if (week.pieces_in_flight > 0) {
    parts.push(`${week.pieces_in_flight} ${plural(week.pieces_in_flight, 'is', 'are')} still being made`)
  }
  if (week.pieces_cancelled > 0) parts.push(`${week.pieces_cancelled} ${plural(week.pieces_cancelled, 'was', 'were')} stopped`)

  const lead = `${week.pieces_planned} ${plural(week.pieces_planned, 'piece was', 'pieces were')} lined up`
  const tail = parts.length > 0 ? `: ${parts.join(', ')}` : ''

  const decisions: string[] = []
  if (week.pieces_dropped > 0) {
    decisions.push(`${week.pieces_dropped} ${plural(week.pieces_dropped, 'story was', 'stories were')} dropped`)
  }
  if (week.pieces_swapped_in > 0) {
    decisions.push(`${week.pieces_swapped_in} ${plural(week.pieces_swapped_in, 'backup was', 'backups were')} swapped in`)
  }
  const decisionTail = decisions.length > 0 ? ` ${decisions.join(' and ')}.` : ''

  return `${lead}${tail}.${decisionTail}`
}

/**
 * Why pieces were held, as clauses that fit "2 were held because …".
 *
 * Keyed on the SAME strings `confirmPlan` writes into `held_reason` and `today-copy.ts` renders on
 * the card. `weekly-review-copy-covers-every-held-reason.test.ts` walks
 * {@link HELD_REASON_SENTENCES} against this map, so a reason added to the card without a clause
 * here fails a test rather than shipping as raw database text in a client's report.
 */
export const HELD_REASON_PHRASES: Record<string, string> = {
  risk_flagged_on_silence: 'nobody answered and we had flagged them',
  silence_cap: 'they were over the number we may publish without anyone answering',
  // ENG-534's five. The sweeps hold a piece for reasons `confirmPlan` never can — the slot came
  // round and something outside the decision stopped it — and a week's report that printed the raw
  // code would be showing a client a database column.
  video_brief_for_human: 'they need a produced video, which is a person’s job',
  no_connection: 'the Instagram account is not connected yet',
  compliance_approval_required:
    'a regulated client’s piece needs an independent approver, and that had not happened',
  publishing_disabled: 'publishing is switched off for this newsroom',
  connection_ambiguous:
    'more than one Instagram account is connected and we will not guess which one you meant',
  // ENG-615 — a slide fell back to the brand template, so the mixed-look carousel waited for a look.
  template_fallback_needs_review: 'the image tool would not draw one slide, so we used your template and held it for a look',
  pictures_pending: 'its pictures were still being made when its time came',
  // ENG-893 — the client's own copy, holding a claim no source backed, waited for a person.
  own_copy_claims_need_review: 'they were your own copy with claims no source could back, so they waited for you to check them',
  checks_need_review: 'our checks flagged them, so they waited for a person instead of being approved automatically',
  // ENG-987 — a figure the sources did not hold.
  invented_numbers: 'a figure on them was not in their sources, so they waited for a person to check it',
}

export function heldReasonPhrase(reason: string): string {
  return HELD_REASON_PHRASES[reason] ?? reason
}

/** One sentence per held reason, biggest first. Empty when nothing was held. */
export function heldSentences(week: WeeklyReviewWindow): string[] {
  return week.held_reasons.map(
    (row) =>
      `${row.count} ${plural(row.count, 'piece was', 'pieces were')} held because ${heldReasonPhrase(row.key)}.`,
  )
}

/** One sentence per failure reason. The reason is the run's own words, printed, never summarised. */
export function failureSentences(week: WeeklyReviewWindow): string[] {
  return week.failure_reasons.map(
    (row) => `${row.count} ${plural(row.count, 'piece failed', 'pieces failed')}: ${row.key}`,
  )
}

/** "‘Wildfire relief’ was approved as a clip reel and made as a carousel." */
export function formatFallbackSentence(entry: {
  headline: string
  planned: string | null
  delivered: string | null
}): string {
  return `“${entry.headline}” was approved as a ${formatLabel(entry.planned).toLowerCase()} and made as a ${formatLabel(entry.delivered).toLowerCase()}.`
}

/** "Most of it was Daily brief — 5 of 9." Null when there is nothing to lead with. */
export function bucketSentence(week: WeeklyReviewWindow): string | null {
  const top = week.by_bucket[0]
  if (!top || week.pieces_planned === 0) return null
  const label = bucketLabel(top.key, readAudienceRegion(week)) ?? top.key
  if (week.by_bucket.length === 1) {
    return `Everything was ${label}.`
  }
  return `Most of it was ${label} — ${top.planned} of ${week.pieces_planned}.`
}

/** "The reason we passed over the most stories was “The sourcing is not strong enough” — 7 stories." */
export function gatesSentence(week: WeeklyReviewWindow): string | null {
  const top = week.rejection_gates[0]
  if (!top) return null
  const label = rejectionGateLabel(top.key) ?? top.key
  return `The reason we passed over the most stories was “${label}” — ${top.count} ${plural(top.count, 'story', 'stories')}.`
}

/** "Three risky picks: one went out after someone approved it, two were held." */
export function riskSentence(week: WeeklyReviewWindow): string | null {
  const risk = week.risk_flagged
  if (risk.total === 0) return null

  const parts: string[] = []
  if (risk.published > 0) parts.push(`${risk.published} went out`)
  if (risk.held > 0) parts.push(`${risk.held} ${plural(risk.held, 'was', 'were')} held`)
  if (risk.dropped > 0) parts.push(`${risk.dropped} ${plural(risk.dropped, 'was', 'were')} dropped`)
  if (risk.other > 0) parts.push(`${risk.other} went another way`)

  const lead = `${risk.total} ${plural(risk.total, 'pick was', 'picks were')} flagged as risky`
  return parts.length > 0 ? `${lead}: ${parts.join(', ')}.` : `${lead}.`
}

/**
 * What the week cost, and what it has cost in total.
 *
 * `partial` is printed rather than hidden. A cumulative figure quietly missing its oldest months is
 * a number the team would spend against; one that says how far back it can see is not.
 */
export function costSentence(week: WeeklyReviewWindow, cumulative: WeeklyReviewWindow): string | null {
  const weekTotal = week.cost.vendor_usd + week.cost.ledger_usd
  if (week.cost.credits === 0 && weekTotal === 0 && week.cost.runs_counted === 0) return null

  const bits: string[] = []
  if (week.cost.credits > 0) {
    bits.push(`${round2(week.cost.credits)} ${plural(week.cost.credits, 'credit', 'credits')}`)
  }
  if (weekTotal > 0) bits.push(`about $${round2(weekTotal).toFixed(2)} in outside services`)
  const spent = bits.length > 0 ? bits.join(' and ') : 'nothing we can put a number on'

  const total = cumulative.cost.vendor_usd + cumulative.cost.ledger_usd
  const totalBit =
    total > 0 || cumulative.cost.credits > 0
      ? ` Since the routine started: ${round2(cumulative.cost.credits)} ${plural(cumulative.cost.credits, 'credit', 'credits')} and about $${round2(total).toFixed(2)}${cumulative.cost.partial ? ', counted from the runs we still hold — the true total is higher' : ''}.`
      : ''

  return `Last week cost ${spent}.${totalBit}`
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** One published piece, as a line: "Thu 3 Sep · Carousel". */
export function pieceLine(piece: WeeklyReviewPiece): string {
  const format = piece.format ? formatLabel(piece.format) : null
  return format ? `${planDateShort(piece.plan_date)} · ${format}` : planDateShort(piece.plan_date)
}

/** "This routine only started on 3 September, so part of this week is not its fault." */
export function partialWeekSentence(report: WeeklyReviewReport): string | null {
  if (!report.partial_week || !report.routine_started_on) return null
  return `This routine started on ${longDate(report.routine_started_on)}, part-way through the week — the days before that were never its to plan.`
}

/** What the screen says when a routine exists but no review has been written yet. */
export const NO_REVIEW_YET =
  'The first review lands on Sunday morning. It reports everything since this routine started, not just the week — one week on its own is never enough to change anything on.'
