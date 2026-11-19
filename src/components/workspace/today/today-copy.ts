/**
 * ENG-533 (ENG-529 U3) — every word the morning card says about a status, in one pure module.
 *
 * ─── Why the wording is not inline in the JSX ───
 *
 * The card renders the same fact in three places: the status line at the top, the per-pick
 * execution state after confirmation, and the history strip. Three inline ternaries is how the
 * header ends up saying "confirmed" while a pick below it still reads "waiting for you". Every
 * sentence on the card therefore comes from one of the functions here, and the component tests
 * import these needles rather than retyping the strings — a copy edit then moves the assertion with
 * the code instead of going red for a reason nobody can act on.
 *
 * ─── The reader is a client, not an operator ───
 *
 * `held`, `queued` and `execution_status` are OUR vocabulary and none of them appears on screen. A
 * gate CODE is the one exception, and only as a last resort: {@link rejectionGateLabel} renders one
 * verbatim when it has no sentence for it, because a passed-over story with no explanation is the
 * worse failure. Every code we know about has a sentence.
 * Andre's rule for this product is plain English and a next action, so every function below returns
 * a sentence a person who has never seen this database could act on.
 *
 * ─── Unknown values degrade, they never blank ───
 *
 * The rejection-gate vocabulary belongs to the MORNING RUN, which ships separately — and did, with
 * a different gate list from the one this file first guessed at; see {@link REJECTION_GATE_LABELS}.
 * A gate code this file has never heard of must still render — as the code itself beside the run's
 * own plain-language `rejection_reason` — because a passed-over story with no explanation is worse
 * than one explained in a word the client has to ask about. Same for a format or bucket a later
 * unit adds. Nothing here may return an empty string for an input it does not recognise.
 */

import { IN_REGION, isAudienceRegion, type AudienceRegion } from '@/lib/editorial/brand-audience'
import { morningRegionProfile } from '@/lib/editorial/morning-region'
import { heldReasonCopy } from '@/lib/editorial/held-reason-copy'
import { FAILURE_REASONS, failureCode, failureDetail, HELD_REASONS, HOLDS_AWAITING_APPROVAL, resolveDeadlineSilenceAction } from '@/lib/editorial/types'
// ENG-556 — the read's OWN constants, not a spelled-out copy. `morning-pack.ts` is the deliberately
// Node-free half of the pack (its docblock: "NO Node imports and no Supabase client"), so a client
// component can import it; `morning-pack-loader.ts` is the half that never may.
import { CANDIDATE_WINDOW_HOURS, MAX_CANDIDATES, readThinReason } from '@/lib/editorial/morning-pack'
import type {
  DailyPlanItemRow,
  DailyPlanRow,
  EditorialRoutineRow,
} from '@/types/database'
import { OWNER_REFRESHES_PER_DAY, isRefreshing, refreshRecordOf } from '@/lib/editorial/refresh-state'
import type { TodayReelCarousel } from '@/lib/editorial/today-view'

// ─── Chips and labels ────────────────────────────────────────────────────────────────────────────

/**
 * The playbook's four buckets, in the words the team uses for them — for the region the plan was
 * made under (ENG-642). The UAE reads "GCC hustle"; a London desk reads "Business & money" for the
 * same code. Read the region off the PLAN with {@link readAudienceRegion}, never off the routine:
 * a client who moves the region on step 1 must not relabel last week's cards.
 */
export function bucketLabel(bucket: string | null | undefined, region?: AudienceRegion | null): string | null {
  if (!bucket) return null
  const profile = morningRegionProfile({ region: region ?? 'UAE', label: '' })
  const known = (profile.buckets as Record<string, { label: string } | undefined>)[bucket]
  return known?.label ?? bucket.replace(/_/g, ' ')
}

/**
 * ENG-642 — the region the run rendered its rulebook for, as recorded on `daily_plans.context`.
 * Null for a plan made before the key existed, which every reader treats as the UAE — the only
 * rulebook there was.
 */
export function readAudienceRegion(context: unknown): AudienceRegion | null {
  const value = (context as { audience_region?: unknown } | null)?.audience_region
  return isAudienceRegion(value) ? value : null
}

/**
 * "Judged for Mid-career product and strategy professionals at banks and fintechs, in the UK —
 * from your brand book." The receipt's one line on WHO the morning was judged for, so a wrong
 * inference is visible on the card the day it happens (ENG-595's lesson: the beat a client typed
 * was never the beat the system searched, and nothing on screen said so for weeks). Null for a plan
 * made before the key existed.
 */
export function readAudienceLine(context: unknown): string | null {
  const region = readAudienceRegion(context)
  if (!region) return null
  const ctx = asRecord(context)
  const label = typeof ctx.audience_label === 'string' ? ctx.audience_label.trim() : ''
  const source = typeof ctx.audience_source === 'string' ? ctx.audience_source : ''
  const who = label || 'the readers'
  const where = region === 'GLOBAL' ? 'worldwide' : `in ${IN_REGION[region]}`
  const from =
    source === 'routine' ? ' (as you set it on step 1).'
    : source === 'lens' ? ' (from your brand voice).'
    : source === 'guideline' ? ' (from your brand book).'
    : source === 'timezone' ? ' (a guess from your time zone; set it on step 1).'
    : '.'
  return `Judged for ${who}, ${where}${from}`
}

/** What the piece will be. `slide_count` is folded in by {@link formatLine}, not here. */
export const FORMAT_LABELS: Record<string, string> = {
  carousel: 'Carousel',
  single_card: 'Single card',
  clip_reel: 'Clip reel',
  video_brief: 'Video brief',
}

export function formatLabel(format: string | null | undefined): string {
  if (!format) return 'Format not set'
  return FORMAT_LABELS[format] ?? format.replace(/_/g, ' ')
}

/**
 * "Carousel · 7 slides" / "Clip reel · 20s" / "Single card".
 *
 * The slide count rides with the format because a carousel's length is the single biggest thing a
 * client wants to correct before it is made, and a number sitting alone in its own chip reads as
 * something else entirely.
 */
export function formatLine(item: Pick<DailyPlanItemRow, 'format' | 'slide_count'>): string {
  const base = formatLabel(item.format)
  if (item.format === 'clip_reel') return `${base} · about 20s`
  if (item.slide_count && item.slide_count > 0) {
    return `${base} · ${item.slide_count} slide${item.slide_count === 1 ? '' : 's'}`
  }
  return base
}

/**
 * The gates the card knows how to name.
 *
 * ⚠ THE MORNING RUN OWNS THIS VOCABULARY, AND THIS MAP GUESSED IT WRONG FOR AS LONG AS BOTH
 * EXISTED. The note that used to sit here said these codes were "a display contract rather than an
 * observed one" because U2 had not shipped yet. U2 shipped; nobody came back. From then until
 * 2026-09-09 every chip on the card named a different gate from the one the run had actually
 * applied — G1–G5 were all wrong, and only G6 and `score` happened to line up.
 *
 * It was visible on the card the whole time, which is the part worth remembering: on 2026-09-08 six
 * stories were chipped "An off-limits topic for this client" directly above the run's own sentence
 * saying they repeated a beat already posted. The chip and the reason under it contradicted each
 * other in plain English, on screen, every morning.
 *
 * The labels below are now written FROM the gate list in `morning-prompt.ts`
 * (`MORNING_SYSTEM_PROMPT`, "THE GATES"), which is the only place that decides what a code means. A
 * gate whose wording changes there changes what the client is told here — so the two are edited
 * together or not at all.
 *
 * The sentence a client actually reads is still the run's own `rejection_reason`; this is the chip
 * above it, and {@link rejectionGateLabel} still falls back to the raw code for anything unknown.
 */
export const REJECTION_GATE_LABELS: Record<string, string> = {
  /** G0 beat — not what this brand covers. ENG-642: a match report on a fintech desk is not opinion. */
  G0: 'Not what this brand covers',
  /** G1 news-not-opinion — opinion, features, PR, sponsored pieces, corporate announcements. */
  G1: 'Opinion or a feature, not news',
  /** G2 source-strength — not carried by a tier-1 outlet or an official source. */
  G2: 'The sourcing is not strong enough',
  /** G3 freshness — outside the 48-hour window, or a running story with no new development. */
  G3: 'Not fresh enough to run today',
  /**
   * G4 brand-safety — SEVEN clauses, of which the client's own off-limits list is only one.
   *
   * The label deliberately does not say "off-limits": a court story dropped for naming a private
   * individual, or a piece dropped for negative-UAE framing, would send the client to a settings
   * screen to look for a topic that was never on it.
   */
  G4: 'Not brand-safe for this client',
  /**
   * G5 not-a-repeat — checked against BOTH what we published (3 days) and what we merely PROPOSED
   * (7 days). "We covered this" would be a false claim about the client's own output for a story
   * that was picked on Monday, dropped, and resurfaced on Friday having never gone out.
   */
  G5: 'We already ran or planned this recently',
  /** G6 material-exists — not enough facts for even the smallest format. */
  G6: 'Nothing solid enough to build on',
  /**
   * Not a gate: it cleared all six and then missed the bar. Phrased as the BAR rather than as a
   * comparison — `morningRejectionSchema`'s own docblock calls it "passed every gate and missed the
   * bar", an absolute threshold, and "other stories scored higher" is simply false on a day with
   * one surviving candidate.
   */
  score: 'It did not clear the bar today',
  /**
   * ENG-1025 follow-up — a watch-list story the model neither picked nor rejected. Recorded so it
   * cannot vanish from the card; it has no gate because the model gave none.
   */
  unchosen: 'Considered, but other stories were chosen',
  /** ENG-1580 — the headline the morning wrote told a different story from its own source. */
  headline_mismatch: 'The headline did not match its source',
  /**
   * NOT a run code. `weekly-review.ts` writes the literal string `'unknown'` for a rejected row
   * whose `rejection_gate` is null, and `weekly-review-copy.ts` renders whatever it is given —
   * so without this the report told a client, in quotation marks, that the reason we passed over
   * the most stories was "unknown".
   */
  unknown: 'No reason was recorded',
}

/** `null` only when there is no gate at all — never for a gate this file has not heard of. */
export function rejectionGateLabel(gate: string | null | undefined): string | null {
  if (!gate) return null
  return REJECTION_GATE_LABELS[gate] ?? gate
}

// ─── Times ───────────────────────────────────────────────────────────────────────────────────────

/**
 * `13:00:00` → `13:00`. Postgres hands back `time` with seconds; nobody schedules to the second.
 *
 * Returns null rather than a guess for anything unparseable, so a broken slot renders as "no time
 * set" instead of as midnight — a piece silently rescheduled to 00:00 is the failure
 * `parseTimeOfDay` returns null for, and this is the same rule at the display end.
 */
export function shortTime(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  if (hour > 23) return null
  return `${String(hour).padStart(2, '0')}:${match[2]}`
}

/**
 * "Thursday 5 September" — the date header, in the ROUTINE'S zone.
 *
 * `plan_date` is a calendar date with no zone of its own, so it is formatted from its parts in UTC
 * rather than parsed as an instant: `new Date('2026-09-05')` is midnight UTC, which renders as
 * 4 September for anyone west of Greenwich. The client's own day must never shift under them.
 */
export function planDateHeading(planDate: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(planDate)
  if (!parts) return planDate
  const date = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])))
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(date)
}

/** "Thu 5 Sep" — the compact form the history strip uses. */
export function planDateShort(planDate: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(planDate)
  if (!parts) return planDate
  const date = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])))
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date)
}

/** `2026-09-05T09:12:00Z` → `09:12` in the routine's zone. Null for anything unreadable. */
export function clockAt(iso: string | null | undefined, timezone: string): string | null {
  if (!iso) return null
  const instant = new Date(iso)
  if (Number.isNaN(instant.getTime())) return null
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone,
    }).format(instant)
  } catch {
    // An unusable stored zone. `resolveRoutineTimezone` reports the same fallback server-side; here
    // the honest answer is the UTC clock rather than no time at all.
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: 'UTC',
    }).format(instant)
  }
}

// ─── The status line under the date ──────────────────────────────────────────────────────────────

export interface StatusLineInput {
  plan: DailyPlanRow | null
  routine: Pick<
    EditorialRoutineRow,
    'status' | 'deadline_time' | 'timezone' | 'pause_reason' | 'deadline_silence_action'
  >
  /** What silence at the deadline would do — from `decideConfirmation`, not a second count. */
  preview: { willPublish: number; willHold: number } | null
  /**
   * ENG-1007 — how many of the day's stories the deadline HELD because nobody approved them
   * (`held_reason = 'no_approval'`). Read off the items, not the routine's current setting: the
   * setting can change after the day locked, and a past card must keep saying what happened.
   */
  heldForNoApproval: number
  /** Who confirmed it, resolved to a display name by the API. */
  confirmedByName: string | null
  /** True when this is a past card being read rather than today's live one. */
  historical: boolean
  /**
   * ENG-1075 — stories a refresh brought in that wait for a person's Approve. Silence never sends
   * them, so the deadline preview does not count them, and "0 pieces go out" read as an empty card.
   */
  awaitingRefreshApproval?: number
  /** ENG-1131 — backups standing in for stories whose article could not be opened, waiting for Approve. */
  awaitingReplacementApproval?: number
}

/**
 * The one sentence at the top that says where the day stands.
 *
 * Every branch is a DIFFERENT FACT and none may be collapsed into another:
 *
 *   paused        the routine is stopped — nothing publishes, and that is a choice someone made
 *   empty         a thin day: the run happened and found nothing worth posting
 *   failed        the run BROKE. Not the same as a thin day, and saying "nothing worth posting"
 *                 for it would be a claim about the world that nobody established.
 *   proposed      answerable, with the deadline and what silence would do
 *   confirmed…    approved, by WHOM and when — a human name, or "automatically" at the deadline
 *
 * The silence sentence names the number that will publish rather than the number proposed, because
 * the cap and the risk hold can make those different and the client is being asked to accept the
 * first one.
 */
export function statusLine(input: StatusLineInput): string {
  const { plan, routine, preview, confirmedByName, historical } = input

  if (routine.status === 'paused') {
    const why = routine.pause_reason?.trim()
    return why
      ? `Paused. Nothing will publish. Reason given: ${why}`
      : 'Paused. Nothing will publish.'
  }
  if (routine.status === 'archived') {
    return 'This newsroom routine has been switched off.'
  }
  if (!plan) {
    return historical
      ? 'No card was made for this day.'
      : 'No card yet today. The morning run has not written one.'
  }

  switch (plan.status) {
    case 'planning':
      return 'Working on today’s card now.'
    case 'empty': {
      // The REASON is deliberately not here. A thin day gets its own screen, and that screen
      // carries `thin_day_reason` — printing it twice, once in the header and once in the card
      // below it, reads as two different statements a client then has to compare.
      //
      // ENG-606 — but "nothing worth posting" and "nothing I can make" are DIFFERENT CLAIMS, and
      // only the count knows which one is true today. A day where the watch list is busy and none
      // of it is citable is not a quiet day; calling it one is the thing a client would correct us
      // on, having watched their own accounts break the story that morning.
      const unreported = readUnverifiedSocialCount(plan.context)
      if (unreported !== null && unreported > 0) {
        return `Nothing I can make today, though ${unreported} ${
          unreported === 1 ? 'story' : 'stories'
        } on your watch list nobody has reported.`
      }
      // ENG-611 — a first card whose feeds have not been opened yet is a wait, not a verdict. The
      // header said "Nothing worth posting today" above a box saying the sources had not been read;
      // a client then has two statements to compare. Different words, same rule as above: the
      // header names the state, the box below carries the sentence.
      if (readThinReason(plan.context) === 'feeds_not_yet_read') {
        return 'Waiting for the first read of your news sources.'
      }
      return 'Nothing worth posting today.'
    }
    case 'failed':
      return plan.failure_reason?.trim()
        ? `Today’s card could not be made: ${plan.failure_reason.trim()}`
        : 'Today’s card could not be made. Nobody has seen a plan for today.'
    case 'cancelled':
      return plan.failure_reason?.trim()
        ? `Stopped: ${plan.failure_reason.trim()}`
        : 'This day was stopped. Nothing went out.'
    case 'proposed': {
      const deadline = shortTime(routine.deadline_time) ?? shortTime(plan.deadline_at?.slice(11, 16))
      const when = deadline ? `by ${deadline}` : 'by the deadline'
      if (!preview) return `Approve ${when}.`
      // ENG-1007 — "don't post it": silence approves nothing, so there is no "goes out" to promise.
      if (resolveDeadlineSilenceAction(routine.deadline_silence_action) === 'hold') {
        return `Approve ${when}. Nothing posts without your approval.`
      }
      const waiting = (input.awaitingRefreshApproval ?? 0) + (input.awaitingReplacementApproval ?? 0)
      const fresh = waitingSentence(input.awaitingRefreshApproval ?? 0, input.awaitingReplacementApproval ?? 0)
      // Nothing would go out on silence and the only stories left are the refresh's: say what is
      // actually waiting, not "0 pieces go out".
      if (waiting > 0 && preview.willPublish === 0 && preview.willHold === 0) {
        return `${fresh.charAt(0).toUpperCase()}${fresh.slice(1)}. Nothing goes out on its own.`
      }
      const going = `${preview.willPublish} ${preview.willPublish === 1 ? 'piece goes' : 'pieces go'} out`
      const also = waiting > 0 ? ` ${fresh.charAt(0).toUpperCase()}${fresh.slice(1)}.` : ''
      if (preview.willHold > 0) {
        return `Do nothing ${when} and ${going}; ${preview.willHold} ${
          preview.willHold === 1 ? 'is' : 'are'
        } held for you.${also}`
      }
      return `Do nothing ${when} and ${going} as proposed.${also}`
    }
    case 'confirmed':
    case 'executing':
    case 'completed': {
      // ENG-1006 — this used to say "Went out as proposed at 11:00" for a silence lock. Nothing
      // goes out at the deadline: the day is APPROVED then, and each piece posts at its own slot.
      // A client who tapped Approve after that moment needs to read that the day was approved
      // without them, and when.
      // ENG-1007 — a routine set to "don't post it" approved nothing at the deadline. The day is
      // locked all the same, so it says HELD, and why, at the plan's own deadline.
      // ENG-1075 — refreshed stories still waiting are said on a locked card too: the day's lock
      // never approved them, and the header is the first thing read.
      const waitingNote = waitingSentence(input.awaitingRefreshApproval ?? 0, input.awaitingReplacementApproval ?? 0)
      const plus = waitingNote ? ` ${waitingNote}.` : ''
      if (plan.confirmation_kind === 'silence' && input.heldForNoApproval > 0) {
        const at = clockAt(plan.deadline_at, plan.timezone)
        return `Held: nobody approved ${at ? `by ${at}` : 'by the deadline'}, and this routine is set not to post without approval.${plus}`
      }
      const how = approvedHow(plan, confirmedByName)
      // "Nobody confirmed", not "nobody answered": a client may have kept or dropped single stories
      // and still not pressed Confirm, and telling them nobody answered would be false.
      return plan.confirmation_kind === 'silence' ? `${how}. Nobody confirmed it by the deadline.${plus}` : `${how}.${plus}`
    }
    default:
      return 'This day is not in a state the card knows how to describe.'
  }
}

/**
 * ENG-1007 — the day's stories the deadline held because nobody approved them. Zero when the
 * deadline ALSO approved something automatically (a confirmation that crashed under "post it" and
 * was finished after the setting changed): the header must not say "Held" over a piece going out.
 */
export function countHeldForNoApproval(
  items: readonly (Pick<DailyPlanItemRow, 'held_reason' | 'auto_approved'> & Partial<Pick<DailyPlanItemRow, 'material'>>)[],
): number {
  if (items.some((item) => item.auto_approved)) return 0
  // ENG-1075 — a story a refresh replaced keeps the hold it had in `material.replaced_held_reason`,
  // so a day the deadline held is not re-read as "approved automatically" once a refresh ran.
  const replacedHold = (item: { material?: unknown }) =>
    (item.material as { replaced_held_reason?: unknown } | null | undefined)?.replaced_held_reason
  return items.filter((item) => item.held_reason === HELD_REASONS.noApproval || replacedHold(item) === HELD_REASONS.noApproval).length
}

/**
 * "Approved automatically at 11:00" / "Approved by Amna at 09:12" — the day's approval, in the
 * plan's own zone like every other clock on the card. One phrase for the header and for each story.
 */
function approvedHow(
  plan: Pick<DailyPlanRow, 'confirmation_kind' | 'confirmed_at' | 'timezone'>,
  confirmedByName: string | null,
): string {
  const at = clockAt(plan.confirmed_at, plan.timezone)
  const when = at ? ` at ${at}` : ''
  if (plan.confirmation_kind === 'silence') return `Approved automatically${when}`
  return `Approved by ${confirmedByName?.trim() || 'someone on the team'}${when}`
}

/**
 * ENG-1006 — how ONE story was approved, on its own card, where the Keep / Swap / Drop buttons
 * were. Asad tapped those after the day had locked and read the card as broken; the answer was
 * only in the header. `null` for a story that was not approved: dropped, swapped out, stopped, or
 * held in place of approval (its held sentence says why).
 */
export function pickApprovalLine(
  item: Pick<DailyPlanItemRow, 'kind' | 'decision' | 'execution_status' | 'held_reason' | 'auto_approved'> &
    Partial<Pick<DailyPlanItemRow, 'material'>>,
  plan: Pick<DailyPlanRow, 'status' | 'confirmation_kind' | 'confirmed_at' | 'timezone'> | null,
  confirmedByName: string | null,
): string | null {
  // ENG-1072 — a refreshed story is approved on its own, whatever the morning's confirmation was.
  if ((item.material as { approved_after_refresh_at?: unknown } | null | undefined)?.approved_after_refresh_at) {
    if (item.execution_status === 'cancelled' || item.decision === 'drop') return null
    if (item.execution_status === 'held' && HOLDS_AWAITING_APPROVAL.has(item.held_reason ?? '')) return null
    // ENG-1131 — a backup approved in place of a story whose article could not be opened.
    if ((item.material as { replaces_unreadable?: unknown } | null | undefined)?.replaces_unreadable) return 'Approved as a replacement.'
    return 'Approved after the refresh.'
  }
  if (!plan?.confirmation_kind) return null
  if (plan.status !== 'confirmed' && plan.status !== 'executing' && plan.status !== 'completed') return null
  if (item.kind !== 'pick' || item.decision === 'drop' || item.decision === 'swap') return null
  if (item.execution_status === 'pending' || item.execution_status === 'cancelled') return null
  if (item.execution_status === 'held' && HOLDS_AWAITING_APPROVAL.has(item.held_reason ?? '')) return null
  // Kept by a person, then the day locked at the deadline: both happened, and saying only
  // "automatically" would tell the person who kept it that nobody did.
  if (plan.confirmation_kind === 'silence' && !item.auto_approved) {
    const at = clockAt(plan.confirmed_at, plan.timezone)
    return at ? `Kept, then approved automatically at ${at}.` : 'Kept, then approved automatically.'
  }
  return `${approvedHow(plan, confirmedByName)}.`
}

/**
 * ENG-1862 — "Approval taken back by Amna at 10:42." In place of the approval line while a story's
 * approval is taken back. A held story's own sentence says what to do; one still being made is told
 * it will wait. Null when nobody took it back.
 */
export function takenBackLine(
  item: Pick<DailyPlanItemRow, 'execution_status'> & Partial<Pick<DailyPlanItemRow, 'approval_taken_back_at' | 'approval_taken_back_by'>>,
  timezone: string,
  names?: Record<string, string>,
): string | null {
  if (!item.approval_taken_back_at) return null
  // Dropped, failed, or gone out since: its own line says so, not a take-back that no longer matters.
  if (['cancelled', 'failed', 'published', 'publishing'].includes(item.execution_status)) return null
  const by = item.approval_taken_back_by ? names?.[item.approval_taken_back_by] : undefined
  const at = clockAt(item.approval_taken_back_at, timezone)
  const line = `Approval taken back${by ? ` by ${by}` : ''}${at ? ` at ${at}` : ''}.`
  return item.execution_status === 'held' ? line : `${line} It will wait for you once it is made.`
}

// ─── Per-piece execution state, after confirmation ───────────────────────────────────────────────

/**
 * The reason written into `held_reason`, said the way a client would say it. ENG-1005 — the words
 * live in `HELD_REASON_COPY`, the one map the card, the bell and the weekly report all read. A
 * stored code this build does not know (an old row, or a newer deploy's code) renders as
 * `Held: <code>`.
 */
export function heldSentence(reason: string | null | undefined): string {
  if (!reason) return 'Held: it needs a person to say yes.'
  return heldReasonCopy(reason)?.card ?? `Held: ${reason}`
}

/**
 * What has happened to one piece since the day was confirmed, in plain words.
 *
 * `pending` deliberately returns null: before confirmation the pick's state is the DECISION row
 * (Keep/Swap/Drop), and printing "Pending" beside it would be a second, contradictory answer to
 * the question the buttons already ask.
 */
export function executionSentence(
  item: Pick<
    DailyPlanItemRow,
    'execution_status' | 'held_reason' | 'failure_reason' | 'slot_time' | 'published_at' | 'format_delivered' | 'format'
  > & Partial<Pick<DailyPlanItemRow, 'material'>>,
  timezone: string,
  /** ENG-1356 — a person rejected the piece; its slot will drop it rather than post it. */
  pieceRejected = false,
): string | null {
  const slot = shortTime(item.slot_time)
  if (pieceRejected && item.execution_status === 'made') {
    return 'Rejected. It will not be posted.'
  }
  switch (item.execution_status) {
    case 'pending':
      return null
    case 'held': {
      // ENG-1131 — a backup standing in for a story whose article could not be opened is not "new
      // since your last card", whatever held reason it shares with refreshed stories.
      const replaces = (item.material as { replaces_unreadable?: { headline?: unknown } } | null | undefined)?.replaces_unreadable
      if (item.held_reason === 'refresh_awaiting_approval' && typeof replaces?.headline === 'string') {
        return `Replaces “${replaces.headline}”, whose article couldn’t be opened. It waits for you to approve it. Nothing is made until you do.`
      }
      return heldSentence(item.held_reason)
    }
    case 'queued':
      return slot ? `Queued to be made, for ${slot}.` : 'Queued to be made. No posting time is left today, so it will wait in the Content Library for you to post.'
    case 'making':
      return 'Being made now.'
    case 'made':
      // ENG-1072 — a piece with no posting time is never posted by itself (`slot_at` null matches no
      // sweep); it waits for a person, so say where it is.
      return slot ? `Made. Going out at ${slot}.` : 'Made. It is in the Content Library for you to post.'
    case 'scheduled':
      return slot ? `Scheduled for ${slot}.` : 'Scheduled.'
    case 'publishing':
      return 'Posting to Instagram now.'
    case 'published': {
      const at = clockAt(item.published_at, timezone)
      return at ? `Published at ${at}.` : 'Published.'
    }
    case 'failed': {
      // `failureDetail` strips the machine prefix the sweeps write (`publish_refused: …`). The code
      // stays on the row for the weekly review and for an operator grepping production; showing it
      // to a client would be leaking a database column into a conversation.
      const why = failureDetail(item.failure_reason)
      return why ? `Did not go out: ${why}` : 'Did not go out. Nothing was posted.'
    }
    case 'cancelled': {
      // ENG-1356 — dropped at its slot because a person rejected it: their decision, not a failure.
      if (failureCode(item.failure_reason) === FAILURE_REASONS.rejected) return 'Not posted. This piece was rejected.'
      const why = failureDetail(item.failure_reason)
      return why ? `Dropped: ${why}` : 'Dropped. This one is not being made.'
    }
    default:
      return null
  }
}

/**
 * The delivered format differed from the planned one.
 *
 * D12's whole premise is that a clip reel outperforms a carousel roughly 100 to 1 on this account,
 * so a plan that said `clip_reel` and produced a carousel is a result the client must be told
 * about rather than a detail. Null when they match or when nothing has been made yet.
 */
export function formatMismatchSentence(
  item: Pick<DailyPlanItemRow, 'format' | 'format_delivered'>,
): string | null {
  if (!item.format_delivered || !item.format) return null
  if (item.format_delivered === item.format) return null
  return `Planned as a ${formatLabel(item.format).toLowerCase()}, made as a ${formatLabel(
    item.format_delivered,
  ).toLowerCase()}.`
}

// ─── Pausing ─────────────────────────────────────────────────────────────────────────────────────

/**
 * What a pause actually did, said out loud.
 *
 * ── Why the second half exists ──
 * A pause stops every piece it CAN stop, and there is exactly one it cannot: a piece already handed
 * to Post for Me. That submission may be live on the client's account this second, so
 * `cancelUnexecutedItems` deliberately leaves it alone and lets settlement finish it. Reporting
 * "3 pieces stopped" while one of them is on its way out is the same lie whether a status column
 * tells it or a sentence does — so the sentence names it, in the client's own terms, at the moment
 * they press the switch.
 *
 * Returns `null` for a resume: a resume un-cancels nothing and has nothing to report.
 */
export function pauseOutcomeMessage(params: {
  paused: boolean
  cancelledItems: number
  stillPublishing: number
}): string | null {
  if (!params.paused) return null

  const stopped =
    params.cancelledItems === 0
      ? 'Paused. Nothing was waiting to go out.'
      : params.cancelledItems === 1
        ? 'Paused. 1 piece stopped.'
        : `Paused. ${params.cancelledItems} pieces stopped.`

  if (params.stillPublishing === 0) return stopped

  const inFlight =
    params.stillPublishing === 1
      ? '1 piece was already being posted and will finish.'
      : `${params.stillPublishing} pieces were already being posted and will finish.`
  return `${stopped} ${inFlight}`
}

// ─── Footage ─────────────────────────────────────────────────────────────────────────────────────

export interface FootageView {
  status: string
  source_account?: string | null
  clip_url?: string | null
  clip_storage_path?: string | null
  licence_note?: string | null
}

/**
 * What a clip reel has to work with, and what the client must do about it.
 *
 * The `unlicensed` sentence is the one that matters: the playbook's hard limit is that a clip is
 * never used without a recorded permission, so "we have a clip" and "we may use this clip" are
 * different facts and this is where the difference is said out loud.
 */
export function footageSentence(footage: FootageView | null | undefined, deadline: string | null): string | null {
  if (!footage) return null
  const by = deadline ? `before ${deadline}` : 'before the deadline'
  switch (footage.status) {
    case 'none':
      return `No clip for this one yet. Paste a link or upload one ${by}, or it becomes a carousel.`
    case 'candidate':
      return footage.source_account
        ? `A clip from @${footage.source_account} looks usable. We will fetch it.`
        : 'A clip has been spotted for this one. We will fetch it.'
    case 'fetched':
      return footage.source_account
        ? `Clip fetched from @${footage.source_account}, which is on your cleared list.`
        : 'Clip fetched from a cleared account.'
    case 'supplied':
      return footage.licence_note?.trim()
        ? `You supplied the clip. Permission noted: ${footage.licence_note.trim()}`
        : 'You supplied the clip.'
    case 'unlicensed':
      return `We found a clip but no permission is recorded, so we cannot use it. Paste a link you have the rights to ${by}, or it becomes a carousel.`
    default:
      return null
  }
}

/**
 * ENG-1032 — the trending watch-list video a morning reel reposts, or null for any other item. It is
 * the story itself: it has no news source to cite, and needs none.
 */
export function readRepostVideo(material: unknown): { account: string; platform: string; postUrl: string } | null {
  const video = (material as { video?: { account?: unknown; platform?: unknown; post_url?: unknown } } | null)?.video
  if (!video || typeof video.account !== 'string' || typeof video.post_url !== 'string') return null
  return { account: video.account, platform: video.platform === 'tiktok' ? 'TikTok' : video.platform === 'x' ? 'X' : video.platform === 'youtube' ? 'YouTube' : 'Instagram', postUrl: video.post_url }
}

/** ENG-1032 — what the card says about a reposted video before the finished one can be watched. */
export function repostVideoSentence(video: { account: string; platform: string }): string {
  const who = video.account.startsWith('@') ? video.account : `@${video.account}`
  return `A trending video from ${who} on ${video.platform}, credited to them in the caption. It is made this morning, and it posts only after you watch and approve the finished video.`
}

/** True while a client can still change what a clip reel is made from. */
export function footageIsAnswerable(footage: FootageView | null | undefined): boolean {
  if (!footage) return true
  return footage.status === 'none' || footage.status === 'unlicensed' || footage.status === 'supplied'
}

// ─── The always-on caveat above the passed-over list ─────────────────────────────────────────────

/**
 * Copied in spirit from `ScanTrendingResult`'s leads header, and for the same reason: it is ALWAYS
 * on, not only when something looks doubtful. A list of stories under the word "rejected" reads as
 * a verdict about those stories. It is not one — it is what one run decided this morning, and the
 * client is the person entitled to disagree with it.
 */
export const PASSED_OVER_CAVEAT =
  'Passed over: the agent’s reasons, not verdicts. Disagree? Tell the chat.'


/**
 * ENG-556 — "what we looked at this morning", read back off the plan.
 *
 * ── Why the card reads the PLAN and not the routine ──
 *
 * This is a statement about one morning. A client who edits their feeds at lunchtime must not find
 * that today's card has quietly started explaining today's picks with this afternoon's settings.
 * `daily_plans.context` is what the run itself recorded, so it stays true after the settings move.
 *
 * ── Defensive to the point of dullness ──
 *
 * `context` is jsonb and arrives as `unknown`, and it holds rows written by every previous version
 * of the run — a plan from before this shipped has none of these keys. Every reader below answers
 * with an empty list rather than throwing, because a receipt that can break the card is worse than
 * one that is sometimes short.
 */

export interface FeedReadLine {
  name: string
  /** `feed_articles.source`. The stable React key — two feeds may carry the same client-typed name. */
  slug: string
  articles: number
  /** `workspace_feed_sources.last_fetch_status`. `failed…` means the feed could not be READ. */
  status: string | null
  /** True when that feed's last fetch failed: "nothing new" would be a false answer for it. */
  unreadable: boolean
  /** ENG-999 — of `articles`, how many could not be opened (paywall / reader block), so were not picked. */
  unopenable: number
}

export interface UnsearchedLine {
  label: string
  reason: string
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object') : []
}

/**
 * ENG-606 (U10) — how many watch-list stories no news source has reported.
 *
 * ⚠ The number that tells a quiet day from a busy one nobody can cite.
 *
 * The run has computed this since U7 and it reached no reader at all — so a morning with eight
 * unreported stories on the watch list and a morning with nothing happening produced the same
 * sentence, "Nothing worth posting today". THR's client got that over three Deadline exclusives.
 *
 * Absent on every plan written before U10, and 0 is a real answer — so the two are kept apart:
 * `null` means the run never recorded it and the card must not claim either way.
 */
export function readUnverifiedSocialCount(context: unknown): number | null {
  const value = asRecord(context).unverified_social_count
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * ENG-606 step 4 — the credit, as a client reads it: the sentence the watch list exists for.
 *
 * ⚠ Lives HERE, not beside the lead service that measures it. `TodayPickCard` is a client
 * component, and a value import from `watched-story-leads` drags a module built for the morning run
 * into the browser bundle — the same hazard `morning-pack-loader` records about importing two
 * numbers from `routine-setup.ts` and pulling `node:dns` along with them.
 *
 * The measurement stays server-side in `headStartHours`, which is where the guard against crediting
 * a story the press actually broke first belongs. This half is only words.
 */
export function headStartLabel(hours: number): string {
  if (hours < 48) return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  const days = Math.floor(hours / 24)
  return `${days} days`
}

/**
 * Says ACCOUNTS rather than a handle when several had it — the stronger fact, and the one the
 * ranking already used. "1 of your accounts" reads as a shortfall, so a single account is named.
 */
export function headStartLine(headStart: {
  accounts: string[]
  firstBy: string
  hours: number
  publisher: string
}): string {
  const who = headStart.accounts.length > 1
    ? `${headStart.accounts.length} of your accounts had this`
    : `${headStart.firstBy} had this`
  return `${who} ${headStartLabel(headStart.hours)} before ${headStart.publisher}.`
}

/** One watch-list story nobody has reported, as the card shows it. */
export interface UnreportedStoryView {
  title: string
  accounts: string[]
  firstBy: string
  topEngagement: number | null
  postUrl: string
  firstPostedAt: string | null
  /** ENG-643 — an outlet the client does not read has this. Shown, never cited. */
  reportedBy: { publisher: string; url: string } | null
}

/**
 * ENG-606 (U10) — the stories behind {@link readUnverifiedSocialCount}.
 *
 * Every field is validated rather than trusted: this is jsonb written by a morning run, read months
 * later by a card, and a row may predate the key entirely. A story with no title is dropped — a
 * bullet with a blank line where the story should be is worse than one fewer bullet.
 *
 * ⚠ `postUrl` is checked for an http(s) scheme HERE as well as at write time. It reaches an `href`,
 * and `javascript:` in an anchor is the one thing a permalink field must never be able to become.
 * `applySocialOrigin` already refuses it; this is the second lock, on the side that renders.
 */
export function readUnreportedStories(context: unknown): UnreportedStoryView[] {
  return asArray(asRecord(context).unreported_social)
    .map((entry) => ({
      title: typeof entry.title === 'string' ? entry.title.trim() : '',
      accounts: Array.isArray(entry.accounts)
        ? entry.accounts.filter((a): a is string => typeof a === 'string' && a.length > 0)
        : [],
      firstBy: typeof entry.firstBy === 'string' ? entry.firstBy : '',
      topEngagement:
        typeof entry.topEngagement === 'number' && Number.isFinite(entry.topEngagement)
          ? entry.topEngagement
          : null,
      postUrl: safeHref(entry.postUrl),
      firstPostedAt: typeof entry.firstPostedAt === 'string' ? entry.firstPostedAt : null,
      reportedBy: readReportedBy(entry.reportedBy),
    }))
    .filter((story) => story.title.length > 0 && (story.firstBy.length > 0 || story.accounts.length > 0))
    .map((story) => ({
      ...story,
      // A story whose accounts list survived but whose `firstBy` did not still has a name to show.
      firstBy: story.firstBy || story.accounts[0],
    }))
}

/** ENG-643 — who reported it, with a link a person can open. Null unless both halves are usable. */
function readReportedBy(value: unknown): { publisher: string; url: string } | null {
  const entry = asRecord(value)
  const publisher = typeof entry.publisher === 'string' ? entry.publisher.trim() : ''
  const url = safeHref(entry.url)
  return publisher && url ? { publisher, url } : null
}

/** An http(s) url, or empty. Anything else never reaches an anchor. */
function safeHref(value: unknown): string {
  if (typeof value !== 'string' || !value) return ''
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

/**
 * ENG-999 — the count beside a feed that DID give us stories. A paywalled paper's stories were read
 * and then left out of the pick list, and "12 stories" alone would leave the client wondering why
 * none of the FT's twelve was ever proposed.
 */
export function feedStoriesLabel(feed: Pick<FeedReadLine, 'articles' | 'unopenable'>): string {
  const stories = `${feed.articles} ${feed.articles === 1 ? 'story' : 'stories'}`
  if (feed.unopenable <= 0) return stories
  if (feed.unopenable >= feed.articles) return `${stories}, none we can open`
  return `${stories} (${feed.unopenable} we can't open)`
}

/** Every enabled feed and what it contributed, newest-first by volume. */
export function readFeedsRead(context: unknown): FeedReadLine[] {
  return asArray(asRecord(context).feeds_read)
    .map((entry, index) => {
      const status = typeof entry.status === 'string' ? entry.status : null
      return {
        name: typeof entry.name === 'string' ? entry.name : '',
        // Falls back to the position so the key stays unique even on a plan written before `slug`
        // was recorded. `name` is client-typed and nothing in the database makes it unique.
        slug: typeof entry.slug === 'string' && entry.slug ? entry.slug : `feed-${index}`,
        articles: typeof entry.articles === 'number' ? entry.articles : 0,
        status,
        // The `status` was recorded for exactly this and then never rendered: a feed whose fetch
        // FAILED was displayed as "nothing new", so the client read a broken feed as a quiet paper
        // — the one conflation the extra query in `morning-pack-loader` exists to prevent.
        unreadable: (status ?? '').startsWith('failed'),
        unopenable:
          typeof entry.unreadableArticles === 'number' && entry.unreadableArticles > 0
            ? Math.min(entry.unreadableArticles, typeof entry.articles === 'number' ? entry.articles : 0)
            : 0,
      }
    })
    .filter((entry) => entry.name.length > 0)
    // Biggest contributor first: the question behind this list is "where did today's stories come
    // from", and a feed that gave nothing is the answer to a different one — kept, but last.
    .sort((a, b) => b.articles - a.articles)
}

/** Where the run did not look, and why. */
export function readUnsearched(context: unknown): UnsearchedLine[] {
  return asArray(asRecord(context).unsearched_platforms)
    .map((entry) => ({
      label: typeof entry.label === 'string' ? entry.label : '',
      reason: typeof entry.reason === 'string' ? entry.reason : '',
    }))
    .filter((entry) => entry.label.length > 0 && entry.reason.length > 0)
}

/** A recorded note, ended so it can be appended to a sentence without running into it. */
function sentence(note: string): string {
  const trimmed = note.trim()
  if (!trimmed) return ''
  const capped = trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
  return /[.!?]$/.test(capped) ? capped : `${capped}.`
}

/**
 * What each trending scan returned, as a sentence.
 *
 * ⚠ FOUR statuses all carry zero topics, and collapsing them into "read, nothing trending" asserts
 * something false about the world. `scan-trending.ts` separates them for a measured reason — that
 * exact sentence reached production once for an `uncorroborated` X scan, discarding five real UAE
 * banking topics and reporting the sector as quiet. `platform_unreadable` is worse here: a routine
 * with `instagram` in `scan_platforms` short-circuits before any search, and this block was the
 * only place it appeared, so the answer to "why was there no Instagram research?" was a claim that
 * we had read Instagram and it was quiet.
 *
 * ── ⚠ `note` is rendered on EVERY branch, including the ones that succeeded ──
 *
 * Found on production 2026-09-10. ENG-599 (U5) built the watched-account step's own reporting —
 * *"read 4 of 5 watched account(s); 1 could not be read (@forbes); 2 post(s) below the trending
 * bar"* — recorded it faithfully in `daily_plans.context`, and this reader dropped it. The note was
 * read into a local and then only spent inside `platform_unreadable` and `uncorroborated`, so on
 * every successful morning the card said "Watched accounts: 22 topics." and nothing else.
 *
 * That is the precise conflation U5 was built to end. It came out of a real correction: an account
 * with 55,960 posts and a post 19 minutes old returned nothing to our scraper, and the morning
 * could not tell that from the account having been quiet. Recording the difference and not showing
 * it leaves the client exactly where they started — a number that looks like an answer.
 */
export function readScanLines(context: unknown): string[] {
  const lines: string[] = []
  for (const entry of asArray(asRecord(context).scan_summaries)) {
    const platform = typeof entry.platform === 'string' ? entry.platform.trim() : ''
    // Dropped, not narrated. Every other reader here filters an unusable entry; this one used to
    // render "A platform: unknown." for a `{}` in the jsonb.
    if (!platform) continue

    const status = typeof entry.status === 'string' ? entry.status : ''
    const topics = typeof entry.topics_found === 'number' ? entry.topics_found : null
    const note = typeof entry.note === 'string' && entry.note.trim() ? entry.note.trim() : null
    // Recorded by the run. The fallback only serves plans written before ENG-556.
    const label =
      typeof entry.platform_label === 'string' && entry.platform_label
        ? entry.platform_label
        : platform === 'x'
          ? 'X'
          : platform.charAt(0).toUpperCase() + platform.slice(1)

    if (platform === 'web') {
      // ENG-643 — the watch-list corroboration search. Its own branch, because every generic line
      // below would misdescribe it: "read, nothing trending" for a morning that searched six
      // stories and confirmed none is the silence-as-calm sentence ENG-599 exists to prevent.
      lines.push(
        status.startsWith('error:')
          ? `${label}: could not be searched (${(note ?? status.slice(6).trim()).replace(/\.$/, '')}).`
          : `${label}: ${note ?? 'searched the watch list'}.`,
      )
    } else if (status.startsWith('error:')) {
      // ENG-2138: the plain reason when the scan gave one ("one of the two Instagram searches…").
      lines.push(`${label}: could not be read (${(note ?? status.slice(6)).trim().replace(/\.$/, '')}).`)
    } else if (status === 'platform_unreadable') {
      lines.push(`${label}: not searched (${(note ?? 'this platform cannot be read for stories').replace(/\.$/, '')}).`)
    } else if (status === 'no_subject') {
      lines.push(
        `${label}: nothing was searched for. This newsroom has not said what it covers yet.`,
      )
    } else if (status === 'uncorroborated') {
      lines.push(
        `${label}: found conversation it could not evidence, so none of it was carried forward`
        + `${note ? ` (${note})` : ''}.`,
      )
    } else if (topics === 0 || status === 'nothing_found') {
      // ⚠ The note belongs here MORE than anywhere else. `topics === 0` from the watched-account
      // step is the exact silence ENG-599 exists to break open: "read, nothing trending" reads as
      // "your accounts were quiet" when the truth may be that none of them could be read at all.
      lines.push(`${label}: read, nothing trending.${note ? ` ${sentence(note)}` : ''}`)
    } else if (topics !== null) {
      lines.push(`${label}: ${topics} topic${topics === 1 ? '' : 's'}.${note ? ` ${sentence(note)}` : ''}`)
    } else if (status) {
      lines.push(`${label}: ${status}.`)
    } else {
      lines.push(`${label}: read.`)
    }
  }
  return lines
}

/**
 * How many stories reached the model, and whether the read hit its ceiling.
 *
 * The window comes from `CANDIDATE_WINDOW_HOURS`, the constant the read itself uses. It was spelled
 * "48 hours" here, so changing the read would have left this sentence asserting the old number with
 * no test failing. `morning-pack.ts` is the deliberately Node-free half, so importing it is safe.
 *
 * The ceiling sentence no longer calls `count` "its ceiling": `candidate_count` is the FILTERED
 * list (rows with no url or title are dropped) while the cap is measured on the raw read, so the
 * two numbers can differ and naming one as the other was a contradiction inside a single sentence.
 */
/**
 * ENG-645 — the day asked for more than it got, said plainly.
 *
 * Both numbers are already on the plan: `max_pieces` in the context (the cap the run was given)
 * and the picks on the row — the candidate line above it says how many stories were read. The
 * line is owed whenever picks fall short of the ask, whether the pack was thin or the editor
 * declined, because "you asked for 10" and "here are 6" are otherwise two facts a client has to
 * put together by counting. Null when the day was filled, or when the run recorded no cap (a plan
 * from before U7).
 */
export function readPickShortfallLine(context: unknown, pickCount: number): string | null {
  const ctx = asRecord(context)
  const asked = typeof ctx.max_pieces === 'number' ? ctx.max_pieces : null
  if (asked === null || pickCount >= asked) return null
  const gave = pickCount === 0 ? 'nothing' : `${pickCount}`
  return `You asked for ${asked} ${asked === 1 ? 'piece' : 'pieces'}; today’s sources gave ${gave} that ${pickCount <= 1 ? 'clears' : 'clear'} the bar.`
}

export function readCandidateLine(context: unknown): string | null {
  const ctx = asRecord(context)
  const count = typeof ctx.candidate_count === 'number' ? ctx.candidate_count : null
  if (count === null) return null

  const stories = `${count} ${count === 1 ? 'story' : 'stories'}`
  const window = `the last ${CANDIDATE_WINDOW_HOURS} hours`
  const line = ctx.candidates_capped === true
    ? `${stories} from ${window} reached the editor. That read stops at ${MAX_CANDIDATES} stories, `
      + 'so there may have been older ones, and a busy publication can crowd out a quieter one.'
    : `${stories} from ${window} reached the editor.`
  // ENG-999 — the stories the run read and could not use, said beside the ones it could.
  const leftOut = typeof ctx.unreadable_left_out === 'number' ? ctx.unreadable_left_out : 0
  if (leftOut <= 0) return line
  return `${line} ${leftOut}${count > 0 ? ' more' : ''} ${leftOut === 1 ? 'was' : 'were'} left out because ${leftOut === 1 ? 'its article sits' : 'their articles sit'} `
    + 'behind a paywall or a block on automated readers, so we cannot make a piece from '
    + `${leftOut === 1 ? 'it' : 'them'}.`
}


/**
 * ENG-559 — consecutive thin days, ending at the most recent one.
 *
 * ── Why it lives HERE and not in `today-view.ts` ──
 *
 * It was written there, beside the `TodayHistoryEntry` it reads, and that broke the build. This is
 * the split `morning-pack.ts` / `morning-pack-loader.ts` exists to make: `today-view.ts` reaches
 * `listWorkspaceFeeds` → `safeFetch` → `node:dns`, so a CLIENT component importing one value from
 * it drags the whole Node graph into a browser bundle. `tsc --noEmit` and the entire test suite
 * were green; only `npm run build` said "the chunking context does not support external modules
 * (request: node:dns)".
 *
 * So the rule this module already followed silently is now stated: pure, `types.ts` (zod only) and
 * type-only imports. Anything the card computes belongs here, not next to the read that loads it.
 *
 * ── Why it counts from the newest end only ──
 *
 * A run that ended last Tuesday is not a problem anyone still has. `history` is newest-first, so
 * the count stops at the first day that produced something — the moment the feeds last worked.
 */
export function countThinRun(
  history: readonly { thinDay: boolean; planDate: string }[],
  today: string,
): number {
  let run = 0
  let expected = today

  for (const entry of history) {
    // CONSECUTIVE DAYS, not consecutive rows. The first version counted rows and ignored
    // `planDate` entirely, so a workspace with three thin days that was then PAUSED a month ago
    // read "3 days running with nothing to post" forever — about a run the docblock says should not
    // warn. A paused or archived routine stops producing plans, and a cron outage or a weekend
    // splits two thin days that the row count would have joined.
    if (entry.planDate !== expected) break
    if (!entry.thinDay) break
    run += 1
    expected = previousDay(expected)
  }

  return run
}

/** `2026-09-07` → `2026-09-06`. UTC arithmetic on a calendar date, never a local one. */
function previousDay(date: string): string {
  const parsed = new Date(`${date}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime())) return ''
  parsed.setUTCDate(parsed.getUTCDate() - 1)
  return parsed.toISOString().slice(0, 10)
}


/**
 * Thin days in a row before the card stops calling it a quiet news day.
 *
 * Two is a coincidence; three is a pattern. Below this the existing message is right as it stands —
 * a day with nothing worth posting is a real editorial outcome and the playbook defends it.
 */
export const THIN_RUN_BEFORE_WARNING = 3


/**
 * ENG-554 — the word above a story's links, and the editorial decision it carries.
 *
 * A story we ARE making has SOURCES: the client is being asked to trust them. A story we are not
 * making — a backup, a passed-over story, a parked one — gets READ IT: the passed-over list is
 * explicitly a judgement the client may disagree with, and calling those links the sources of
 * something we are not producing names the wrong act.
 *
 * Here rather than at each call site because the literal was in three files and asserted in a
 * fourth. Rewording the invitation to disagree — the point of having a second word at all — was a
 * four-file edit, and a partial one leaves two lists disagreeing about one story.
 */
export const SOURCE_LABELS = {
  /** Picks: this is going out, and these are what back it. */
  making: 'Sources',
  /** Backups, passed over, parked: not being made, so read it and disagree. */
  notMaking: 'Read it',
} as const

/**
 * ENG-1025 — the social/news tag on a pick: where the story came from this morning.
 */
export function storyFromTag(storyFrom: 'watch_list' | 'feeds' | 'x_search' | 'wider_search' | undefined): string | null {
  if (storyFrom === 'watch_list') return 'From your watch list'
  if (storyFrom === 'feeds') return 'From the news'
  // ENG-1172 — a video the top-up search found, outside the watch list.
  if (storyFrom === 'x_search') return 'Found on X, searching your topics'
  if (storyFrom === 'wider_search') return 'Found on TikTok, searching your topics'
  return null
}

/**
 * ENG-1025 — "Posted by 4 accounts you watch: …", with the best engagement seen. Engagement is
 * "about" because it is what the run saw that morning and keeps growing afterwards.
 */
export function postedByLine(watch: {
  accounts: readonly string[]
  first_by: string
  top_engagement?: number | null
  found_through?: readonly string[] | null
}): string {
  // ENG-1133 — only the accounts the posts came THROUGH are watched. A collab or repost owned by
  // somebody else is named as "with", never called "an account you watch". Old picks carry no
  // `found_through`, and for them the posting accounts are the best record there is.
  const watched = watch.found_through?.length ? watch.found_through : watch.accounts
  const watchedKeys = new Set(watched.map((a) => a.toLowerCase()))
  const others = watch.accounts.filter((a) => !watchedKeys.has(a.toLowerCase()))
  const withOthers = others.slice(0, 2).join(' and ')

  const named = watched.slice(0, 3).join(', ')
  const rest = watched.length > 3 ? ` and ${watched.length - 3} more` : ''
  const who = watched.length > 1
    ? `Posted by ${watched.length} accounts you watch: ${named}${rest}${withOthers ? `, with ${withOthers}` : ''}`
    : withOthers
      ? `Posted by ${withOthers} with ${watched[0]}, an account you watch`
      : `Posted by ${watch.accounts[0] ?? watched[0] ?? watch.first_by}, an account you watch`
  const engagement = typeof watch.top_engagement === 'number' && watch.top_engagement > 0
    ? ` · about ${watch.top_engagement.toLocaleString('en-US')} likes and comments`
    : ''
  return `${who}${engagement}.`
}

/** ENG-1025 — "Also trending on X and Reddit." */
export function alsoTrendingLine(platforms: readonly string[]): string | null {
  if (platforms.length === 0) return null
  return `Also trending on ${platforms.length === 1 ? platforms[0] : `${platforms.slice(0, -1).join(', ')} and ${platforms[platforms.length - 1]}`}.`
}

/**
 * ENG-1025 — the card's note on a morning the watch list could not lead. Three different asks of the
 * client, so three sentences: nothing for them to do, a read we failed, an empty list they can fill.
 */
export function feedsFallbackNote(context: unknown): string | null {
  const c = (context ?? {}) as { source_mode?: unknown; fallback_reason?: unknown }
  if (c.source_mode !== 'feeds_fallback') return null
  switch (c.fallback_reason) {
    case 'watch_list_unread':
      return 'We could not read your watch list this morning, so today’s picks come from the news.'
    case 'no_watch_list':
      return 'You are not watching any accounts yet, so today’s picks come from the news. Add accounts in Routine settings.'
    case 'none_read_for_ideas':
      return 'None of your watched accounts is ticked “read for ideas”, so today’s picks come from the news. Tick it in Routine settings.'
    default:
      return 'Nothing on your watch list had been reported by a major news outlet today, so these come from the news.'
  }
}

// ─── ENG-1072 — refreshing today's card ──────────────────────────────────────────────────────────

/** How long the outcome of the last refresh stays on the card. */
const REFRESH_NOTE_FRESH_MS = 2 * 60 * 60 * 1000

/**
 * The sentence under the header about the card's refresh: running, nothing new, did not finish, or
 * what the last one brought. Null when there is nothing worth saying.
 */
export function refreshNote(
  plan: Pick<DailyPlanRow, 'context' | 'refreshing_since' | 'timezone'> | null,
  now: Date,
): string | null {
  if (!plan) return null
  if (isRefreshing(plan, now)) {
    return 'Refreshing. It takes about three minutes. Your card stays as it is until the new stories arrive.'
  }
  const last = refreshRecordOf(plan).last_refresh
  if (!last || now.getTime() - Date.parse(last.at) > REFRESH_NOTE_FRESH_MS) return null
  const since = clockAt(last.since, plan.timezone)
  switch (last.outcome) {
    case 'nothing_new':
      return since
        ? `Nothing new since ${since}. Your card is unchanged. That refresh did not count towards today’s two.`
        : 'Nothing new since the last card. Your card is unchanged.'
    case 'refreshed': {
      const added = last.new ?? 0
      const replaced = last.replaced ?? 0
      const at = clockAt(last.at, plan.timezone)
      return `Refreshed${at ? ` at ${at}` : ''}: ${added} new ${added === 1 ? 'story' : 'stories'} to approve${
        replaced > 0 ? `, ${replaced} replaced` : ''
      }.`
    }
    case 'failed':
    case 'plan_moved':
      return 'The last refresh did not finish. Nothing on your card changed. Try again.'
  }
}

/** ENG-1075 — "2 new stories from your refresh wait for you to approve them" (no full stop), or ''. */
function refreshWaitingSentence(waiting: number): string {
  if (waiting <= 0) return ''
  return `${waiting} new ${waiting === 1 ? 'story' : 'stories'} from your refresh ${waiting === 1 ? 'waits' : 'wait'} for you to approve ${waiting === 1 ? 'it' : 'them'}`
}

/**
 * ENG-1131 — "1 backup replacing a story we couldn't open waits for you to approve it" (no full
 * stop), joined to the refresh's sentence when both apply, or ''.
 */
function waitingSentence(refreshed: number, replacements: number): string {
  const backup = replacements > 0
    ? `${replacements} ${replacements === 1 ? 'backup' : 'backups'} replacing ${replacements === 1 ? 'a story' : 'stories'} we couldn’t open ${replacements === 1 ? 'waits' : 'wait'} for you to approve ${replacements === 1 ? 'it' : 'them'}`
    : ''
  return [refreshWaitingSentence(refreshed), backup].filter(Boolean).join('; ')
}

/** Whether the Refresh button is offered, and the line beside it ("1 refresh left today"). */
export function refreshButtonState(
  plan: Pick<DailyPlanRow, 'status' | 'proposed_at' | 'context' | 'refreshing_since'> | null,
  input: { historical: boolean; routineActive: boolean; viewerIsStaff: boolean; now: Date },
): { show: boolean; disabled: boolean; left: string | null } {
  if (!plan || input.historical || !input.routineActive) return { show: false, disabled: true, left: null }
  if (plan.status === 'planning' || plan.status === 'cancelled') return { show: false, disabled: true, left: null }
  if (plan.status === 'failed' && !plan.proposed_at) return { show: false, disabled: true, left: null }
  const running = isRefreshing(plan, input.now)
  if (input.viewerIsStaff) return { show: true, disabled: running, left: null }
  const remaining = Math.max(0, OWNER_REFRESHES_PER_DAY - (refreshRecordOf(plan).owner_refreshes ?? 0))
  return {
    show: true,
    disabled: running || remaining === 0,
    left: remaining === 0 ? 'No refreshes left today' : `${remaining} ${remaining === 1 ? 'refresh' : 'refreshes'} left today`,
  }
}

/** ENG-1373 — what a chosen video carousel's story card says, stage by stage. PURE. */
export function reelCarouselLine(progress: TodayReelCarousel | null): { text: string; link: string | null } {
  switch (progress?.stage) {
    case 'plan_ready':
      return { text: 'The plan for your video carousel is ready.', link: 'Check and approve the plan' }
    case 'making':
      return { text: 'Plan approved. The video carousel is being made; it appears in your library in a few minutes for a last look.', link: null }
    case 'made':
      return { text: 'The video carousel is made. Once you approve it, it posts in this slot instead of the reel.', link: 'Watch and approve it' }
    case 'failed':
      return { text: `The video carousel could not be made. ${progress.error ?? ''}`.trim(), link: null }
    default:
      return { text: 'Video carousel chosen. Its plan is being made and appears in your library in a few minutes for you to check and approve.', link: null }
  }
}
