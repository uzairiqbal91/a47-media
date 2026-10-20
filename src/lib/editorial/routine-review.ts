/**
 * ENG-538 (ENG-529 U7) — the routine, written back to the client in their own language.
 *
 * ── Why this is a pure function and not JSX ──
 * The review page is the last screen before a client hands an unattended process their Instagram
 * account, and it is the only screen on which the whole routine is visible at once. What it says
 * therefore has to be testable on its own: "a routine with no Instagram connected says so", "a
 * workspace with no brand book says the off-limits rules stay on the routine", "a paused routine
 * says nothing will run" are assertions about SENTENCES, and a component test that renders five
 * steps to reach them would be measuring the wizard, not the words.
 *
 * So the whole review is one pure function over one plain object. Every branch below has a test in
 * `__tests__/routine-review.test.ts`, and the wizard renders whatever it returns.
 *
 * ── Every sentence carries its step ──
 * HubSpot's setup wizard ends on a review the operator can edit rather than a summary they can only
 * accept, and the difference is entirely in whether each line knows where it came from. Each
 * sentence names the step that owns it, so "change this" is a jump rather than a restart.
 *
 * ── Pure, and it must stay pure ──
 * `types.ts` (zod only) and `off-limits.ts` (which imports only `types.ts`) are the entire import
 * list. The wizard is a client component and imports this directly; a Supabase or `node:*` edge
 * here would be a client bundle carrying a database driver.
 */

import { CAROUSEL_SLIDE_CENTS, PIECE_CENTS } from '@/lib/usage/prices'

import { IN_REGION, type AudienceRegion } from './brand-audience'
import { DEFAULT_SLIDES } from './morning-prompt'
import { OFF_LIMITS_KEYS, TREND_SCAN_CREDITS, chargedScanPlatforms, clipReelsEnabled, type DeadlineSilenceAction, type OffLimits, type RoutineStatus } from './types'
import { normalizeOffLimitsExtra, OFF_LIMITS_PROMPTS } from './off-limits'

/** Which screen a sentence came from, so "change this" knows where to go. */
export type RoutineSetupStep = 1 | 2 | 3 | 4 | 5 | 6

/**
 * ENG-596 — SIX steps, and the watch list is now its own.
 *
 * It used to sit at the bottom of "Formats and footage", under a heading about reels, where the one
 * decision a client makes about WHOSE POSTS WE READ was the last thing on a screen about how many
 * pieces to publish. ENG-594 makes those accounts the source of the day's stories, so they get a
 * screen — placed after what we read and before the ban list, which is the order Andre described.
 *
 * ⚠ THESE NUMBERS ARE ADDRESSES, not decoration. Every review sentence carries the step it came
 * from so "Change" can jump there; inserting a step renumbers five of the six, and a sentence left
 * on its old number sends the client to the wrong screen. `routine-review.test.ts` asserts every
 * sentence names a step that exists — it does NOT assert it names the RIGHT one.
 */
export const ROUTINE_SETUP_STEP_TITLES: Record<RoutineSetupStep, string> = {
  1: 'Your beat',
  // ENG-1025 — no longer shown (see `RoutineSetupFlow`'s STEPS); kept so old links and stored drafts
  // that name step 2 still have a title.
  2: 'What to read',
  3: 'Accounts we watch',
  4: 'Off limits',
  5: 'Formats',
  6: 'When',
}

/**
 * A stable id per sentence, so a test names the branch it is asserting rather than an array index —
 * an index moves the moment a sentence is inserted above it, and the assertion still passes against
 * the wrong line.
 */
export type RoutineReviewSentenceId =
  | 'paused'
  | 'beat'
  /** ENG-641 — who the newsroom writes for, and where. */
  | 'audience'
  | 'reading'
  | 'volume'
  | 'clock'
  | 'silence'
  /** ENG-645 — fewer posting times than pieces: the extra pieces would be made and never posted. */
  | 'slot_shortfall'
  | 'posting'
  | 'off_limits'
  | 'off_limits_extra'
  /** ENG-644 — the brand book's own "never cover" lines, as step 4 leaves them. */
  | 'banned_beats'
  | 'guideline_mirror'
  /** ENG-596 — accounts we READ. Kept apart from `footage`, which is a §8 licence claim. */
  | 'watched'
  | 'footage'

export interface RoutineReviewSentence {
  id: RoutineReviewSentenceId
  /** The step this sentence is edited on. */
  step: RoutineSetupStep
  text: string
  /**
   * `warn` marks a sentence describing something that will NOT work as the client probably expects
   * — a paused routine, no publications, no Instagram, rules that reach no writer. It is not an
   * error: every one of these states saves fine and the routine still runs. It is the difference
   * between a summary and a briefing.
   */
  tone: 'note' | 'warn'
}

export interface RoutineReviewInput {
  status: RoutineStatus
  timezone: string
  /** `HH:MM` or `HH:MM:SS` — Postgres reads `time` back with seconds. */
  morningTime: string
  deadlineTime: string
  slotTimes: readonly string[]
  maxPieces: number
  weekendMaxPieces: number
  silenceCap: number
  /** ENG-1007 — "If nobody approves by the deadline": post it, or don't. */
  deadlineSilenceAction: DeadlineSilenceAction
  preferClipReel: boolean
  offLimits: OffLimits
  /** ENG-644 — the brand book's own "never cover" lines as step 4 leaves them. */
  bannedBeats?: readonly string[]
  /** The client's free "anything else" line, as typed. */
  offLimitsExtra: string | null
  /**
   * ENG-1034 — accounts whose videos may be reposted (read, and "repost videos" left on). Credited
   * in the caption; the team switches an account off after a takedown.
   */
  clearedFootageHandles: readonly string[]
  /**
   * Accounts we merely READ for ideas. No permission claimed, and none needed.
   *
   * ENG-598 — each entry is "`@handle` on Platform", not a bare handle. A handle stopped being an
   * identifier the moment two platforms were addable: `@variety` is Variety magazine on Instagram
   * and an unrelated individual with seven followers on TikTok (measured 2026-09-10), and a client
   * watching both would have been shown the same word twice with nothing to tell them apart.
   */
  watchedAccountHandles: readonly string[]
  /** Publications the routine will actually read — enabled feeds only, in display order. */
  feedNames: readonly string[]
  scanPlatforms: readonly string[]
  primaryBeats: readonly string[]
  /** ENG-641 — who the newsroom writes for, and where. */
  audienceLabel: string
  audienceRegion: AudienceRegion
  instagramConnected: boolean
  publishEnabled: boolean
  /** False when the workspace has no editorial guideline record to mirror the off-limits lines into. */
  hasGuideline: boolean
}

/**
 * Drop the seconds Postgres adds. `08:30:00` and `08:30` are the same time and only one of them is
 * something a person says out loud.
 */
export function displayTime(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim())
  if (!match) return value.trim()
  return `${match[1].padStart(2, '0')}:${match[2]}`
}

/**
 * `Asia/Dubai` → `Dubai`. The city is the part a client recognises; the continent is filing.
 *
 * A zone with no `/` (`UTC`) keeps its whole name, and underscores become spaces (`America/New_York`
 * → `New York`) — the IANA spelling is a database key, not English.
 */
export function displayTimezone(timezone: string): string {
  const tail = timezone.split('/').pop() ?? timezone
  return tail.replace(/_/g, ' ')
}

/** `['a','b','c']` → `'a, b and c'`. Oxford-free, because the client reads it as a sentence. */
export function joinPlainList(items: readonly string[]): string {
  const clean = items.map((item) => item.trim()).filter(Boolean)
  if (clean.length === 0) return ''
  if (clean.length === 1) return clean[0]
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`
}

/**
 * ENG-645 — what a day of `pieces` costs, as the setup screen quotes it. ENG-1142: US cents of
 * usage, from the price list: a carousel piece of {@link DEFAULT_SLIDES} slides
 * ({@link PIECE_CENTS} carousel + {@link CAROUSEL_SLIDE_CENTS} a slide) and one trend scan per
 * platform the routine watches. Today only the trend scans are charged; pieces are charged from
 * pricing step 5, so the quote already shows what a day will cost. An estimate: a single card is
 * fewer slides, a clip reel none.
 */
export function dailyCreditEstimate(pieces: number, scanPlatforms: readonly string[]): number {
  // ENG-1369 — Instagram and TikTok are inside the morning's price: never quoted as a scan charge.
  return pieces * (PIECE_CENTS.carousel + DEFAULT_SLIDES * CAROUSEL_SLIDE_CENTS) + chargedScanPlatforms(scanPlatforms).length * TREND_SCAN_CREDITS
}

/**
 * ENG-645 — the one rule about posting times, written once for the review screen, the Save
 * button and the interview route: a routine needs at least one posting time per piece. A pick
 * past the last slot gets no `slot_at` (`assignSlots` in `morning-validate.ts`), is still made and
 * charged, and is never posted — `NULL slot_at` matches no sweep. Null when the routine is fine.
 */
export function slotShortfall(
  maxPieces: number,
  slotTimes: readonly string[],
): { asked: number; have: number; missing: number; sentence: string } | null {
  const have = slotTimes.length
  if (have >= maxPieces) return null
  const missing = maxPieces - have
  return {
    asked: maxPieces,
    have,
    missing,
    sentence:
      `You asked for ${maxPieces} ${plural(maxPieces, 'piece', 'pieces')} a day but gave `
      + `${have} posting ${plural(have, 'time', 'times')}. Add ${missing} more, or ask for fewer pieces.`,
  }
}

/** `x` → `X`, `tiktok` → `TikTok`. The platforms the trending scan can actually read (ENG-1369: Instagram and TikTok too). */
const SCAN_PLATFORM_LABELS: Record<string, string> = { x: 'X', reddit: 'Reddit', instagram: 'Instagram', tiktok: 'TikTok' }

function scanLabel(platform: string): string {
  const key = platform.trim().toLowerCase()
  return SCAN_PLATFORM_LABELS[key] ?? platform.trim()
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

/**
 * The whole routine as a list of plain sentences.
 *
 * Order is the order a client thinks about it: what is stopped, what you cover, what I read, how
 * much, when, what happens if you say nothing, where it goes, what I will not touch, and what I can
 * use footage from.
 */
export function buildRoutineReview(input: RoutineReviewInput): RoutineReviewSentence[] {
  const sentences: RoutineReviewSentence[] = []
  const zone = displayTimezone(input.timezone)
  const morning = displayTime(input.morningTime)
  const deadline = displayTime(input.deadlineTime)

  // ── Stopped ──
  // First, and only when true. A paused routine that reads like a running one is the difference
  // between "I'm away this week" and "nothing happened and nobody said why".
  if (input.status === 'paused') {
    sentences.push({
      id: 'paused',
      step: 6,
      tone: 'warn',
      text: 'This routine is paused, so none of the below runs until you resume it.',
    })
  } else if (input.status === 'archived') {
    sentences.push({
      id: 'paused',
      step: 6,
      tone: 'warn',
      text: 'This routine is archived and cannot be restarted. Saving here will not bring it back.',
    })
  }

  // ── Step 1: the beat ──
  sentences.push(
    input.primaryBeats.length > 0
      ? {
          id: 'beat',
          step: 1,
          tone: 'note',
          /**
           * ENG-596 — "You cover X" read as a REPLACEMENT for the beat, and it is an ADDITION.
           *
           * Seen on THR in production: the client typed one chip and the review said "You cover
           * streaming wars.", while the beat actually searched was "streaming wars; Film & TV
           * Business, Box Office, Casting & Production, Industry Controversies". The sentence
           * described a narrower publication than the one being set up, on the last screen before
           * the client commits — the one place the summary has to be true.
           */
          text:
            `I will weigh ${joinPlainList(input.primaryBeats)} alongside the beat I already know `
            + 'from your brand voice.',
        }
      : {
          id: 'beat',
          step: 1,
          tone: 'note',
          // Not a warning: a workspace with a Master Lens has a beat whether or not anybody typed
          // it into this column, and saying "you have no beat" would be false.
          text: 'You have not listed any beats, so I will work from your brand voice alone.',
        },
  )

  // ENG-641 — the audience, on the review because it is what U3 and U4 will act on: the feeds
  // recommended and the morning's whole sense of "impact" follow from this one line.
  sentences.push({
    id: 'audience',
    step: 1,
    tone: 'note',
    text: `I write for ${input.audienceLabel.replace(/…$/, '')}${
      input.audienceRegion === 'GLOBAL' ? ', worldwide.' : `, in ${IN_REGION[input.audienceRegion]}.`
    }`,
  })

  // ── What I read — ENG-1025: the watch list leads; the publication feeds are a hidden safety net ──
  // Step 2 ("What to read") is gone from setup. The feeds still run, so the sentence names them only
  // as the safety net and never warns about an empty list: a workspace with no feeds is now a
  // workspace whose morning comes from its watch list, not one with "nothing to read".
  const scans = input.scanPlatforms.map(scanLabel).filter(Boolean)
  const scanClause = scans.length > 0 ? `, check ${joinPlainList(scans)} for what is trending,` : ''
  sentences.push({
    id: 'reading',
    step: 3,
    tone: 'note',
    text: `Each morning I will read the accounts you watch${scanClause} and only pick a story a major news outlet, or two other reputable ones, has reported${
      input.feedNames.length > 0 ? `; ${joinPlainList(input.feedNames)} are my safety net when your accounts are quiet` : ''
    }.`,
  })

  // ── Step 5: how much ──
  const weekendClause =
    input.weekendMaxPieces === input.maxPieces
      ? ''
      : input.weekendMaxPieces === 0
        ? ', and nothing at weekends'
        : `, and up to ${input.weekendMaxPieces} at weekends`
  // Promised only while reels are actually made (ENG-1032 turns them on); a promise the morning cannot
  // keep is the lie ENG-603 removed.
  const clipClause = input.preferClipReel && clipReelsEnabled()
    ? ' When a trending video fits your brand — from your watch list first, then X and TikTok by your topics — I will make it a branded reel; you watch each one before it posts.'
    : input.preferClipReel
      ? ''
    : ' I will make everything as a carousel, even when a video is trending.'
  sentences.push({
    id: 'volume',
    step: 5,
    tone: 'note',
    text: `I will propose up to ${input.maxPieces} ${plural(input.maxPieces, 'piece', 'pieces')} a day${weekendClause}.${clipClause}`,
  })

  // ── Step 6: the clock ──
  sentences.push({
    id: 'clock',
    step: 6,
    tone: 'note',
    text: `The card lands at ${morning} ${zone} time and you have until ${deadline} to change anything.`,
  })

  // ── Step 6: what silence means ──
  // Spelled out on the review as well as chosen on step 6: it is the one behaviour a client cannot
  // discover by using the product, because discovering it means it has already published something.
  // ENG-1007 — "don't post it" has no cap or risk clause: nothing goes out unapproved at all.
  const capClause =
    input.silenceCap === 0
      ? ' Nothing goes out unanswered.'
      : input.silenceCap < input.maxPieces
        ? ` At most ${input.silenceCap} ${plural(input.silenceCap, 'piece', 'pieces')} go out that way.`
        : ''
  sentences.push({
    id: 'silence',
    step: 6,
    tone: 'note',
    text:
      input.deadlineSilenceAction === 'hold'
        ? `If nobody approves by ${deadline}, nothing goes out — the stories are held, and none is posted without approval.`
        : `If nobody answers by ${deadline}, what I proposed goes out as it stands — except anything `
          + `I have flagged as risky, which waits for you.${capClause}`,
  })

  // ── Step 6: one posting time per piece ──
  const shortfall = slotShortfall(input.maxPieces, input.slotTimes)
  if (shortfall) {
    sentences.push({ id: 'slot_shortfall', step: 6, tone: 'warn', text: shortfall.sentence })
  }

  // ── Step 6: where it goes ──
  const slots = input.slotTimes.map(displayTime)
  if (!input.publishEnabled) {
    sentences.push({
      id: 'posting',
      step: 6,
      tone: 'note',
      text: 'I will not post anything myself. Every finished piece waits in the workspace for you to publish.',
    })
  } else if (!input.instagramConnected) {
    sentences.push({
      id: 'posting',
      step: 6,
      tone: 'warn',
      text:
        `Nothing will post until Instagram is connected. Until then the plan still runs and the `
        + `finished ${plural(slots.length, 'piece', 'pieces')} wait for you.`,
    })
  } else {
    sentences.push({
      id: 'posting',
      step: 6,
      tone: 'note',
      text: `Posting to Instagram at ${joinPlainList(slots)}.`,
    })
  }

  // ── Step 4: what I will not touch ──
  const onClasses = OFF_LIMITS_KEYS.filter((key) => input.offLimits[key])
  sentences.push(
    onClasses.length > 0
      ? {
          id: 'off_limits',
          step: 4,
          tone: 'note',
          text: `I will not touch ${joinPlainList(onClasses.map((key) => OFF_LIMITS_PROMPTS[key].reviewPhrase))}.`,
        }
      : {
          id: 'off_limits',
          step: 4,
          tone: 'warn',
          // A real answer, and one worth reading twice before saving: it means a war story or a
          // named defendant can reach the card.
          text: 'You have switched off all four topic limits, so anything your publications carry can be proposed.',
        },
  )

  const extra = normalizeOffLimitsExtra(input.offLimitsExtra)
  if (extra) {
    sentences.push({
      id: 'off_limits_extra',
      step: 4,
      tone: 'note',
      text: `You have also asked me never to cover: ${extra}`,
    })
  }

  // ENG-644 — the brand book's own rules, as the client leaves them on step 4.
  const own = (input.bannedBeats ?? []).map((line) => line.trim()).filter(Boolean)
  if (own.length > 0) {
    sentences.push({
      id: 'banned_beats',
      step: 4,
      tone: 'note',
      text: `Your brand book says never to cover ${joinPlainList(own.slice(0, 5))}${own.length > 5 ? ` and ${own.length - 5} more` : ''}.`,
    })
  }

  // ── Step 4: where those rules live ──
  // Only shown when there is something to mirror. "Your brand book has no extra rules in it" is not
  // news; "the rules you just wrote reach nobody" is.
  if (onClasses.length > 0 || extra) {
    sentences.push(
      input.hasGuideline
        ? {
            id: 'guideline_mirror',
            step: 4,
            tone: 'note',
            text: 'These also go into your brand book, so the writer sees them and not just the planner.',
          }
        : {
            id: 'guideline_mirror',
            step: 4,
            tone: 'warn',
            text:
              'This workspace has no brand book yet, so these are kept on the routine only. The '
              + 'planner will apply them; the writer will not see them until a brand book exists.',
          },
    )
  }

  /**
   * ── Step 3: the accounts we watch ──
   *
   * TWO SENTENCES, because they are two different claims and ENG-557 split them for a reason.
   * Reading what a public account posts needs no permission; cutting their video into a reel does.
   *
   * ⚠ This used to be ONE sentence over every handle with any text in it, so a client who added a
   * competitor read-only — the DEFAULT state of a new row — was told on the last screen before Save
   * that "I can pull clips from @them, where you have recorded permission." No permission had been
   * recorded, the step's own copy said the opposite, and the honest else-branch only appeared when
   * the list was completely empty. A false licence claim is the worst thing this summary can say.
   */
  if (input.watchedAccountHandles.length > 0) {
    sentences.push({
      id: 'watched',
      step: 3,
      tone: 'note',
      text:
        `I will read ${joinPlainList(input.watchedAccountHandles)} for ideas. `
        + 'That steers what we cover; we never republish their pictures.',
    })
  }

  sentences.push(
    input.clearedFootageHandles.length > 0
      ? {
          id: 'footage',
          step: 3,
          tone: 'note',
          text:
            `I may repost videos from ${joinPlainList(input.clearedFootageHandles)}, with the creator `
            + 'credited in the caption. Every video waits for a person to watch it before it posts.',
        }
      : {
          id: 'footage',
          step: 3,
          tone: 'note',
          text:
            'No account on your watch list is set to have its videos reposted, so the morning will '
            + 'not propose any video.',
        },
  )

  return sentences
}
