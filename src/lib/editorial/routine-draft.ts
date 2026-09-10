/**
 * ENG-538 (ENG-529 U7) — the wizard's answers, as one plain object, and the three things it becomes.
 *
 * ── Why this is not `useState` scattered through five steps ──
 * Three of this unit's requirements are claims about STATE, not about pixels: "the default path is
 * six taps because everything is already answered", "opening the settings again pre-fills from the
 * saved routine", and "the review page says what will actually be saved". A component test that
 * clicked through five screens to check any of them would be measuring the wizard's plumbing; a
 * test that calls {@link draftFromContext} and reads a field is measuring the requirement.
 *
 * So the wizard holds ONE {@link RoutineDraft} and this module owns every transformation of it:
 *   • {@link draftFromContext} — the GET response in (a saved routine, or nothing yet)
 *   • {@link draftToReviewInput} — what the review page's sentence builder reads
 *   • {@link draftToRequestBody} — what the PUT sends
 *
 * The review page and the save therefore read the SAME object. A review that could describe one
 * routine while the save wrote another is the shape this rules out: the last screen before an
 * unattended process gets an Instagram account has to be describing the thing it is about to do.
 *
 * PURE. `types.ts`, `off-limits.ts`, `routine-review.ts` and type-only database imports. The wizard
 * is a client component and imports this directly.
 */

import type { EditorialRoutineRow } from '@/types/database'

import {
  formatPreferencesSchema,
  offLimitsSchema,
  ROUTINE_DEFAULTS,
  type OffLimits,
  type WatchedAccountPlatform,
} from './types'
import { readStoredFootageAccounts } from './footage-accounts'
import { normalizeOffLimitsExtra } from './off-limits'
import { displayTime, type RoutineReviewInput } from './routine-review'
/**
 * ⚠ `import type`, and it must stay that way. `routine-setup.ts` is NODE-ONLY — it reaches
 * `safeFetch` (`node:dns`, `undici`) through `addWorkspaceFeed` and the markdown renderers through
 * the guideline saver. A type-only import is erased at compile time and costs nothing; drop the
 * `type` keyword and this module stops being importable from a client component, which is the one
 * thing it exists to be.
 */
import type { RoutineFeedSuggestionState, RoutineSetupContext } from './routine-setup'

/** One cleared account as the form holds it. `added_by`/`added_at` are the server's, never the form's. */
export interface ClearedFootageDraft {
  handle: string
  /**
   * ENG-598 — which platform the handle lives on.
   *
   * Optional so every existing construction site and fixture stays valid; a missing value reads as
   * Instagram everywhere, which is what every row written before U4 actually is.
   */
  platform?: WatchedAccountPlatform
  permissionNote: string
  /** ENG-557 — read their posts for story ideas. Needs no permission and claims none. */
  readForIdeas: boolean
  /** ENG-557 — we may cut their video into a reel. THIS is what `permissionNote` records. */
  clipsAllowed: boolean
  /**
   * ENG-597 — when this handle checked out readable, in THIS sitting.
   *
   * Draft-only and deliberately not sent to the server: the durable record is
   * `watched_account_checks`, written by the check endpoint from the actor it verified. A
   * `checkedAt` the browser sent back in the save would be a claim the client makes about itself,
   * which is the same thing `added_by` has never been read from a request body for.
   *
   * Optional, so an entry loaded from a routine that predates U3 is simply UNSET rather than
   * asserted to have passed a check that never ran.
   */
  checkedAt?: string | null
}

export interface RoutineDraft {
  primaryBeats: string[]
  /** Suggestion feed URLs that should be ON. */
  suggestionFeedUrls: string[]
  /** Ids of this workspace's own added feeds that should be ON. */
  customFeedIds: string[]
  offLimits: OffLimits
  offLimitsExtra: string
  preferClipReel: boolean
  maxPieces: number
  weekendMaxPieces: number
  clearedFootage: ClearedFootageDraft[]
  timezone: string
  morningTime: string
  deadlineTime: string
  slotTimes: string[]
  /**
   * Carried, not asked.
   *
   * The interview has no publishing switch (D5: silence-at-deadline is a STATEMENT in v1, not a
   * toggle), but an existing routine may have had publishing turned off elsewhere. Reading it into
   * the draft and sending it back unchanged is what stops a settings save from silently re-arming
   * publishing for a client who had deliberately stopped it.
   */
  publishEnabled: boolean
}

/**
 * A beat that mentions lifestyle or the wider world, so the tier-2 and global feeds start ticked.
 *
 * Pre-ticking every feed would be the wrong default in the expensive direction: the more feeds a
 * workspace reads, the more the same three stories arrive from three angles and crowd a three-piece
 * day. Tier 1 is the papers of record and is always on; the other two groups are on only when the
 * client's own beat says they are relevant, and are one tap away either way.
 */
const LIFESTYLE_BEAT = /lifestyle|leisure|food|dining|restaurant|travel|event|entertainment|culture|fashion|retail|hospitality|weekend/i
const GLOBAL_BEAT = /world|global|international|geopolit|foreign|abroad|cross[- ]border|worldwide|overseas/i

/** Which suggestion groups a beat argues for, beyond the always-on tier 1. */
export function suggestedTiersForBeat(beat: string | null): { tier2: boolean; global: boolean } {
  const text = beat ?? ''
  return { tier2: LIFESTYLE_BEAT.test(text), global: GLOBAL_BEAT.test(text) }
}

function defaultSuggestionUrls(
  suggestions: readonly RoutineFeedSuggestionState[],
  beat: string | null,
): string[] {
  const wanted = suggestedTiersForBeat(beat)
  return suggestions
    .filter((suggestion) => {
      if (suggestion.tier === 'tier1') return true
      if (suggestion.tier === 'tier2') return wanted.tier2
      return wanted.global
    })
    .map((suggestion) => suggestion.feedUrl)
}

/**
 * The wizard's opening state.
 *
 * With a saved routine this is the EDIT path and every answer comes from the row — including
 * `publish_enabled`, which no screen shows. Without one it is the first run: `ROUTINE_DEFAULTS` for
 * everything the database would default to anyway, the publisher's own timezone where they have set
 * one, and the tier-1 feeds ticked.
 *
 * Times are stripped of the seconds Postgres reads `time` back with. `08:30:00` in an
 * `<input type="time">` is not wrong so much as unanswerable — the control shows an empty field for
 * a value it cannot parse, and the client is asked a question that already had an answer.
 */
export function draftFromContext(context: RoutineSetupContext): RoutineDraft {
  const routine = context.routine

  if (!routine) {
    return {
      primaryBeats: [...context.primaryBeats],
      suggestionFeedUrls: defaultSuggestionUrls(context.suggestions, context.beat),
      customFeedIds: context.customFeeds.filter((feed) => feed.enabled).map((feed) => feed.id),
      offLimits: offLimitsSchema.parse({}),
      offLimitsExtra: context.offLimitsExtra ?? '',
      preferClipReel: ROUTINE_DEFAULTS.format_preferences.prefer_clip_reel,
      maxPieces: ROUTINE_DEFAULTS.max_pieces,
      weekendMaxPieces: ROUTINE_DEFAULTS.weekend_max_pieces,
      clearedFootage: [],
      timezone: context.suggestedTimezone || ROUTINE_DEFAULTS.timezone,
      morningTime: ROUTINE_DEFAULTS.morning_time,
      deadlineTime: ROUTINE_DEFAULTS.deadline_time,
      slotTimes: [...ROUTINE_DEFAULTS.slot_times],
      publishEnabled: ROUTINE_DEFAULTS.publish_enabled,
    }
  }

  // Lenient, and that is load-bearing: this column is replaced wholesale on save, so an entry the
  // strict schema rejects would open the form with no accounts and the next save would DELETE every
  // licence record the workspace had. See `footage-accounts.ts`.
  const footage = readStoredFootageAccounts(routine.cleared_footage_accounts)
  const formats = formatPreferencesSchema.safeParse(routine.format_preferences ?? {})

  return {
    primaryBeats: [...context.primaryBeats],
    suggestionFeedUrls: context.suggestions
      .filter((suggestion) => suggestion.enabled)
      .map((suggestion) => suggestion.feedUrl),
    customFeedIds: context.customFeeds.filter((feed) => feed.enabled).map((feed) => feed.id),
    // A stored object missing a key means that class is OFF LIMITS, not that it is allowed — the
    // schema's per-key default is `true` and this is the read that depends on it.
    offLimits: offLimitsSchema.parse(routine.off_limits ?? {}),
    offLimitsExtra: context.offLimitsExtra ?? '',
    preferClipReel: formats.success
      ? formats.data.prefer_clip_reel
      : ROUTINE_DEFAULTS.format_preferences.prefer_clip_reel,
    maxPieces: routine.max_pieces,
    weekendMaxPieces: routine.weekend_max_pieces,
    clearedFootage: footage.map((account) => ({
      handle: account.handle,
      // ENG-598 — carried out of storage and back in on save. Dropping it here would send every
      // stored TikTok account back to the server as Instagram the next time anyone opened setup
      // and pressed save, without touching the watch list at all.
      platform: account.platform ?? 'instagram',
      permissionNote: account.permission_note ?? '',
      // `!== false`, so an entry stored before the ticks existed opens with both ON — which is what
      // this list meant when that entry was written.
      readForIdeas: account.read_for_ideas !== false,
      clipsAllowed: account.clips_allowed !== false,
    })),
    timezone: routine.timezone,
    morningTime: displayTime(routine.morning_time),
    deadlineTime: displayTime(routine.deadline_time),
    slotTimes: (routine.slot_times ?? []).map(displayTime),
    publishEnabled: routine.publish_enabled,
  }
}

/**
 * ENG-560 — "start setup again": the interview from the top, without destroying what a reset does
 * not mean.
 *
 * ── Why this is not just `draftFromContext({ ...context, routine: null })` ──
 *
 * That was the obvious implementation and it is a data-loss bug. The fresh branch returns
 * `clearedFootage: []`, and `cleared_footage_accounts` is one of the columns `upsertRoutine`
 * replaces WHOLESALE. So the first save after a reset would silently delete every §8 permission
 * record the workspace held — the exact failure `footage-accounts.ts` exists to prevent, arriving
 * through the front door with a green tick. A recorded permission is a claim someone made about the
 * real world, not a preference to be defaulted.
 *
 * The same reasoning covers custom feeds: a publication the client pasted by hand is not something
 * the defaults know how to re-suggest, so a reset that dropped them would quietly narrow the
 * newsroom's reading and nothing on the screen would say so.
 *
 * ── What a reset therefore means here ──
 *
 * Every answer the interview ASKS goes back to its default — times, pieces per day, off-limits
 * topics, formats, which suggested publications are ticked. Two things are carried forward, and both
 * are shown on the steps that own them, so removing them stays possible and stays deliberate:
 *
 *   * the cleared footage accounts, on the "Accounts we watch" step
 *   * feeds the client added themselves, on the reading step
 *
 * The client can still empty either. The difference is that they have to mean it.
 */
export function draftForStartOver(context: RoutineSetupContext): RoutineDraft {
  const fresh = draftFromContext({ ...context, routine: null })
  const current = context.routine ? draftFromContext(context) : null

  return {
    ...fresh,
    // ⚠ RESET EXPLICITLY. `draftFromContext` reads both of these from the CONTEXT rather than the
    // routine, so they are identical in its fresh and edit branches and `{ ...context, routine:
    // null }` carried them straight through. The confirm dialog says "every answer goes back to its
    // default" and names exactly two exceptions; the beat going stale is the case the button exists
    // for, and a client who pressed it found their old beat still typed in on step 1.
    primaryBeats: [],
    offLimitsExtra: '',
    // Carried, not defaulted. See the docblock — this list is a licence record.
    clearedFootage: current?.clearedFootage ?? [],
    // A hand-added publication survives; the SUGGESTED ones go back to the default tick set, which
    // is what "start again" means for a choice the interview re-asks.
    customFeedIds: current?.customFeedIds ?? [...fresh.customFeedIds],
  }
}

/** Names for the feeds the draft says will be read, in the order the client sees them. */
export function draftFeedNames(draft: RoutineDraft, context: RoutineSetupContext): string[] {
  const wanted = new Set(draft.suggestionFeedUrls)
  const wantedCustom = new Set(draft.customFeedIds)
  return [
    ...context.suggestions.filter((s) => wanted.has(s.feedUrl)).map((s) => s.name),
    ...context.customFeeds.filter((feed) => wantedCustom.has(feed.id)).map((feed) => feed.name),
  ]
}

/**
 * What the review page reads.
 *
 * `status` comes from the SAVED routine, not the draft: pausing is not something this screen does,
 * and a review that quietly described a paused routine as running would be the one screen where
 * that mattered. A workspace with no routine yet is `active` — it is about to be.
 */
/**
 * The accounts a save will actually STORE — the one predicate, used by everything that counts them.
 *
 * ENG-596 review: this filter chain lived only inside `draftToRequestBody`, and three other places
 * counted the list their own way. Each disagreement was visible to a client:
 *
 *   • the REVIEW named handles the save then dropped, and described read-only accounts as licensed
 *   • the wizard's cap counted blank rows, so ten clicks of "Add an account" locked the client out
 *     of adding a real one while storing none
 *   • the read-cap warning counted rows that were never stored, firing when nothing was wrong
 *
 * A row is dropped when it claims nothing, or when it claims a clip licence with no note. Dropped
 * rather than refused at the last screen: a half-filled row left behind in the form must not be
 * able to fail a whole interview (ENG-557).
 */
export function storableFootageAccounts(
  clearedFootage: readonly ClearedFootageDraft[],
): ClearedFootageDraft[] {
  return clearedFootage
    .filter((account) => account.handle.trim())
    .filter((account) => account.readForIdeas || account.clipsAllowed)
    .filter((account) => !account.clipsAllowed || account.permissionNote.trim())
}

export function draftToReviewInput(
  draft: RoutineDraft,
  context: RoutineSetupContext,
): RoutineReviewInput {
  return {
    status: context.routine?.status ?? 'active',
    timezone: draft.timezone,
    morningTime: draft.morningTime,
    deadlineTime: draft.deadlineTime,
    slotTimes: draft.slotTimes,
    maxPieces: draft.maxPieces,
    weekendMaxPieces: draft.weekendMaxPieces,
    // Not asked on this screen; a saved routine keeps its own value and a new one takes the default.
    silenceCap: context.routine?.silence_cap ?? ROUTINE_DEFAULTS.silence_cap,
    preferClipReel: draft.preferClipReel,
    offLimits: draft.offLimits,
    offLimitsExtra: normalizeOffLimitsExtra(draft.offLimitsExtra),
    // ENG-596 — the LICENSED ones only. Naming a read-only account here made the review claim a §8
    // permission that was never recorded, on the last screen before the client commits.
    clearedFootageHandles: storableFootageAccounts(draft.clearedFootage)
      .filter((account) => account.clipsAllowed)
      .map((account) => account.handle.trim()),
    // ENG-598 — the handle ALONE stopped identifying an account once TikTok became addable. The
    // same spelling is two different accounts on the two platforms, so a client watching `@variety`
    // on both would have read "I will read @variety and @variety for ideas" — a sentence that is
    // either a duplicate or a typo, and is neither.
    watchedAccountHandles: storableFootageAccounts(draft.clearedFootage)
      .filter((account) => account.readForIdeas)
      .map((account) =>
        `${account.handle.trim()} on ${(account.platform ?? 'instagram') === 'tiktok' ? 'TikTok' : 'Instagram'}`,
      ),
    feedNames: draftFeedNames(draft, context),
    scanPlatforms: context.routine?.scan_platforms ?? [...ROUTINE_DEFAULTS.scan_platforms],
    primaryBeats: draft.primaryBeats,
    instagramConnected: context.instagramConnected,
    publishEnabled: draft.publishEnabled,
    hasGuideline: context.hasGuideline,
  }
}

/** The PUT body. Shaped by the route's `bodySchema`, which is `.strict()` — extra keys are a 400. */
export function draftToRequestBody(
  draft: RoutineDraft,
  options: { wasReset?: boolean } = {},
): Record<string, unknown> {
  return {
    timezone: draft.timezone,
    morning_time: draft.morningTime,
    deadline_time: draft.deadlineTime,
    slot_times: draft.slotTimes,
    max_pieces: draft.maxPieces,
    weekend_max_pieces: draft.weekendMaxPieces,
    publish_enabled: draft.publishEnabled,
    prefer_clip_reel: draft.preferClipReel,
    off_limits: draft.offLimits,
    off_limits_extra: normalizeOffLimitsExtra(draft.offLimitsExtra),
    cleared_footage_accounts: storableFootageAccounts(draft.clearedFootage)
      .map((account) => ({
        handle: account.handle.trim(),
        // ENG-598 — sent explicitly. Omitting it would let the route's own default silently
        // re-platform a TikTok account to Instagram on every save.
        platform: account.platform ?? 'instagram',
        permission_note: account.permissionNote.trim() || undefined,
        read_for_ideas: account.readForIdeas,
        clips_allowed: account.clipsAllowed,
      })),
    primary_beats: draft.primaryBeats,
    suggestion_feed_urls: draft.suggestionFeedUrls,
    custom_feed_ids: draft.customFeedIds,
    // ENG-560 — always present so the `.strict()` schema sees the same key set either way.
    //
    // It does NOT fail loudly when absent: the route's `z.boolean().optional().default(false)`
    // parses a body without the key and records an ordinary edit. Said plainly because the previous
    // wording claimed a guarantee the schema does not give.
    was_reset: options.wasReset === true,
  }
}
