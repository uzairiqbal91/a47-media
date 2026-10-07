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

import { z } from 'zod'

import { ALL_FEED_SUGGESTIONS, recommendFeeds, type RecommendedFeed } from '@/lib/feed/recommend-feeds'
import type { EditorialRoutineRow } from '@/types/database'

import { AUDIENCE_LABEL_MAX_CHARS, AUDIENCE_REGIONS, type AudienceRegion } from './brand-audience'
import {
  formatPreferencesSchema,
  MAX_PIECES_PER_DAY,
  offLimitsSchema,
  parseTimeOfDay,
  DEADLINE_SILENCE_ACTIONS,
  resolveDeadlineSilenceAction,
  ROUTINE_DEFAULTS,
  timeOfDaySchema,
  WATCHED_ACCOUNT_PLATFORMS,
  type DeadlineSilenceAction,
  type OffLimits,
  type WatchedAccountPlatform,
} from './types'
import { normalizeFootageHandle, readStoredFootageAccounts } from './footage-accounts'
import { normalizeOffLimitsExtra } from './off-limits'
import { displayTime, type RoutineReviewInput } from './routine-review'
import type { WatchedAccountCheckStatus } from './watched-account-check-copy'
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
   * ENG-1034 — repost this account's videos (credited in the caption). On unless the team turned it
   * off after a takedown. Optional so every older draft and fixture stays valid; missing = on.
   */
  repostVideos?: boolean
  /**
   * True once the person flipped the switch in this sitting. Only a flipped switch is SENT: a save
   * that did not touch it must not overwrite a team member's takedown made after this page loaded.
   */
  repostVideosTouched?: boolean
  /**
   * ENG-597 / ENG-1008 — what the account check last said about this handle, and when.
   *
   * Never sent to the server: the durable record is `watched_account_checks`, written by the check
   * endpoint from the actor it verified. A result the browser sent back in the save would be a claim
   * the client makes about itself, the same reason `added_by` has never been read from a request.
   *
   * Filled from that table on every load ({@link withStoredChecks}), and stamped by the Add button
   * in the sitting it runs. ENG-1008: it used to be stamped ONLY by the Add button, so every saved
   * account opened as "Not checked" on the next visit — and a client reasonably read that as "these
   * accounts are not being read". Null when no check was ever recorded (an account added before the
   * check existed, or in an environment with no vendor token).
   */
  lastCheck?: { status: WatchedAccountCheckStatus; checkedAt: string } | null
}

export interface RoutineDraft {
  primaryBeats: string[]
  /**
   * ENG-644 — the brand book's own "never cover" lines, as step 4 now edits them (a chip removed is
   * a rule removed from `section_3.banned_beats`). The routine's generated lines are never in here.
   */
  bannedBeats: string[]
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
   * ENG-1007 — "If nobody approves by the deadline": `publish` (post it, D5's default) or `hold`
   * (don't post it). Asked on the timing step, next to the deadline it is about.
   */
  deadlineSilenceAction: DeadlineSilenceAction
  /**
   * Carried, not asked.
   *
   * The interview has no publishing switch, but an existing routine may have had publishing turned
   * off elsewhere. Reading it into
   * the draft and sending it back unchanged is what stops a settings save from silently re-arming
   * publishing for a client who had deliberately stopped it.
   */
  publishEnabled: boolean
  /**
   * ENG-641 — who this newsroom writes for, and where. Pre-filled from the context's RESOLVED
   * audience (the saved answer, else the inference) so the screen always shows something true, and
   * sent back on Save — so a client who never touched it saves exactly what they were shown.
   */
  audienceLabel: string
  audienceRegion: AudienceRegion
}

/**
 * ENG-610 — the recommendation for what the DRAFT says, not for what was saved.
 *
 * `context.suggestions` is the server's recommendation for the beat chips and region as they were
 * when the page loaded. A client who types "football and the Premier League" on step 1 must see The
 * Guardian's Premier League feed on step 2 before saving anything — so the same pure recommender
 * runs again here, over the draft. The lens beat and the brand book's publications do not change
 * between load and save; the chips and the region can.
 */
function liveRecommendation(
  draft: Pick<RoutineDraft, 'primaryBeats' | 'audienceRegion'>,
  context: RoutineSetupContext,
): RecommendedFeed[] {
  return recommendFeeds({
    region: draft.audienceRegion,
    beat: context.beat,
    primaryBeats: draft.primaryBeats,
    tier1Publications: context.tier1Publications,
  })
}

function recommendedUrls(draft: Pick<RoutineDraft, 'primaryBeats' | 'audienceRegion'>, context: RoutineSetupContext): string[] {
  return liveRecommendation(draft, context)
    .filter((feed) => feed.recommended)
    .map((feed) => feed.feedUrl)
}

/**
 * The publications step 2 shows for this draft, in the order it shows them.
 *
 * Every feed the server listed stays on the screen — a row the workspace holds cannot be hidden by
 * a recompute, because this is the screen that switches it off — re-judged by the live
 * recommendation: recommended with its reason, or not. A feed the live recommendation names that
 * the server did not (the beat typed after the page loaded) is appended, not yet held by the
 * workspace; the save adds it from the allowlist like any other ticked suggestion.
 */
export function draftSuggestions(draft: RoutineDraft, context: RoutineSetupContext): RoutineFeedSuggestionState[] {
  const live = liveRecommendation(draft, context)
  const verdicts = new Map(live.map((feed) => [feed.feedUrl, feed]))
  const listed = new Set(context.suggestions.map((suggestion) => suggestion.feedUrl))

  const kept = context.suggestions.map((suggestion) => {
    const verdict = verdicts.get(suggestion.feedUrl)
    return verdict
      ? { ...suggestion, recommended: verdict.recommended, reason: verdict.reason, why: verdict.why }
      : { ...suggestion, recommended: false, reason: suggestion.note, why: 'available' as const }
  })
  const added = live
    .filter((feed) => !listed.has(feed.feedUrl))
    .map((feed) => ({ ...feed, feedId: null, enabled: false }))

  // Recommended first, in the recommender's order; then the rest, the live ones in its order and
  // the server-only ones after them in the server's (the sort is stable).
  const position = new Map(live.map((feed, index) => [feed.feedUrl, index]))
  const rank = (feed: RoutineFeedSuggestionState): [number, number] => [
    feed.recommended ? 0 : 1,
    position.get(feed.feedUrl) ?? live.length,
  ]
  return [...kept, ...added].sort((a, b) => {
    const [groupA, positionA] = rank(a)
    const [groupB, positionB] = rank(b)
    return groupA - groupB || positionA - positionB
  })
}

/**
 * The ticks follow the recommendation until the client saves.
 *
 * Applied to every draft change and acting only when the beat chips or the region moved: a feed the
 * new recommendation adds is ticked; one it drops is unticked — unless the workspace already holds
 * it switched on, which is a choice somebody made and only a tap on step 2 may undo. A feed the
 * client ticked or unticked by hand is not in either delta and keeps their answer.
 */
export function followRecommendation(before: RoutineDraft, after: RoutineDraft, context: RoutineSetupContext): RoutineDraft {
  const sameBeats =
    before.primaryBeats.length === after.primaryBeats.length &&
    before.primaryBeats.every((beat, index) => beat === after.primaryBeats[index])
  if (sameBeats && before.audienceRegion === after.audienceRegion) return after

  const was = new Set(recommendedUrls(before, context))
  const now = new Set(recommendedUrls(after, context))
  const heldOn = new Set(context.suggestions.filter((suggestion) => suggestion.enabled).map((suggestion) => suggestion.feedUrl))

  const ticks = after.suggestionFeedUrls.filter((url) => now.has(url) || !was.has(url) || heldOn.has(url))
  for (const url of now) if (!was.has(url) && !ticks.includes(url)) ticks.push(url)
  return { ...after, suggestionFeedUrls: ticks }
}

/**
 * ENG-645 — `count` posting times spread evenly from `first` to `last`, as `HH:MM`, minutes rounded
 * to the nearest five. One slot returns `first`; a window of zero width repeats it. An unreadable
 * time (nothing the clock can parse) falls back to the defaults' first and last slot rather than
 * to midnight — a slot that silently became 00:00 would post a client's piece at midnight.
 */
export function spreadSlots(count: number, first: string, last: string): string[] {
  const from = parseTimeOfDay(first) ?? parseTimeOfDay(ROUTINE_DEFAULTS.slot_times[0])!
  const to = parseTimeOfDay(last) ?? parseTimeOfDay(ROUTINE_DEFAULTS.slot_times[ROUTINE_DEFAULTS.slot_times.length - 1])!
  const fromMinutes = from.hour * 60 + from.minute
  const toMinutes = Math.max(fromMinutes, to.hour * 60 + to.minute)
  const slots: string[] = []
  for (let index = 0; index < Math.max(1, count); index += 1) {
    const fraction = count <= 1 ? 0 : index / (count - 1)
    const minutes = Math.min(23 * 60 + 55, Math.round((fromMinutes + (toMinutes - fromMinutes) * fraction) / 5) * 5)
    slots.push(`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`)
  }
  return slots
}

/**
 * ENG-645 — the posting times follow the number of pieces, upward only.
 *
 * Applied to every draft change like {@link followRecommendation}, and acting only when the number
 * of pieces ROSE past the number of posting times: the list grows to one slot per piece, spread
 * evenly between the times the client already had first and last — never before the first, so a
 * slot cannot land ahead of the answer-by time the existing first slot already respects. Lowering
 * the pieces keeps every slot (more posting times than pieces is allowed), and removing a slot by
 * hand is a decision this never reverses — the review screen names the shortfall instead.
 */
export function followPieces(before: RoutineDraft, after: RoutineDraft): RoutineDraft {
  if (after.maxPieces <= before.maxPieces || after.slotTimes.length >= after.maxPieces) return after
  const first = after.slotTimes[0] ?? ROUTINE_DEFAULTS.slot_times[0]
  const last = after.slotTimes[after.slotTimes.length - 1] ?? ROUTINE_DEFAULTS.slot_times[ROUTINE_DEFAULTS.slot_times.length - 1]
  return { ...after, slotTimes: spreadSlots(after.maxPieces, first, last) }
}

/** What starts ticked on a first run: exactly what the server recommended for the loaded state. */
function defaultSuggestionUrls(suggestions: readonly RoutineFeedSuggestionState[]): string[] {
  return suggestions.filter((suggestion) => suggestion.recommended).map((suggestion) => suggestion.feedUrl)
}

/**
 * ENG-1008 — lay the stored check results over a watch list.
 *
 * Matched on (platform, normalised handle), the table's primary key, so there is at most one row
 * per account. An account with no row is left as it is.
 *
 * Applied on load AND to a restored browser draft: the restore never trusts a check result from
 * browser storage (it must not, see `lastCheck`), so a draft restored without this would show every
 * account unchecked again, which is the bug this exists to fix arriving by the other door.
 */
export function withStoredChecks(
  footage: ClearedFootageDraft[],
  checks: RoutineSetupContext['watchedAccountChecks'] | undefined,
): ClearedFootageDraft[] {
  if (!checks || checks.length === 0) return footage
  const stored = new Map(
    checks.map((check) => [
      `${check.platform}:${normalizeFootageHandle(check.handle)}`,
      { status: check.status, checkedAt: check.checkedAt },
    ]),
  )
  return footage.map((account) => {
    const found = stored.get(`${account.platform ?? 'instagram'}:${normalizeFootageHandle(account.handle)}`)
    return found ? { ...account, lastCheck: found } : account
  })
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
      bannedBeats: [...context.ownBannedBeats],
      suggestionFeedUrls: defaultSuggestionUrls(context.suggestions),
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
      deadlineSilenceAction: ROUTINE_DEFAULTS.deadline_silence_action,
      publishEnabled: ROUTINE_DEFAULTS.publish_enabled,
      audienceLabel: context.audience.resolved.label,
      audienceRegion: context.audience.resolved.region,
    }
  }

  // Lenient, and that is load-bearing: this column is replaced wholesale on save, so an entry the
  // strict schema rejects would open the form with no accounts and the next save would DELETE every
  // licence record the workspace had. See `footage-accounts.ts`.
  const footage = readStoredFootageAccounts(routine.cleared_footage_accounts)
  const formats = formatPreferencesSchema.safeParse(routine.format_preferences ?? {})

  return {
    primaryBeats: [...context.primaryBeats],
    bannedBeats: [...context.ownBannedBeats],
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
    clearedFootage: withStoredChecks(footage.map((account) => ({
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
      repostVideos: account.repost_videos !== false,
    })), context.watchedAccountChecks),
    timezone: routine.timezone,
    morningTime: displayTime(routine.morning_time),
    deadlineTime: displayTime(routine.deadline_time),
    slotTimes: (routine.slot_times ?? []).map(displayTime),
    deadlineSilenceAction: resolveDeadlineSilenceAction(routine.deadline_silence_action),
    publishEnabled: routine.publish_enabled,
    audienceLabel: context.audience.resolved.label,
    audienceRegion: context.audience.resolved.region,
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
    // ENG-644 — the brand book's own rules are not an answer the interview asks; a reset that
    // emptied them would delete a client's editorial policy behind a "start again" button.
    bannedBeats: [...context.ownBannedBeats],
    // ENG-641 — likewise: "start again" means back to what the brand book says, not the last edit.
    audienceLabel: context.audience.inferred.label,
    audienceRegion: context.audience.inferred.region,
    offLimitsExtra: '',
    // Carried, not defaulted. See the docblock — this list is a licence record.
    clearedFootage: current?.clearedFootage ?? [],
    // ENG-1007 — carried too. "Don't post without approval" is a client's standing instruction, and
    // a reset that quietly put it back to "post it" would re-grant unattended publishing behind a
    // "start again" button. It stays on the timing step, where changing it is one deliberate tap.
    deadlineSilenceAction: current?.deadlineSilenceAction ?? fresh.deadlineSilenceAction,
    // A hand-added publication survives; the SUGGESTED ones go back to the default tick set, which
    // is what "start again" means for a choice the interview re-asks. ENG-610: that set is the
    // recommendation for the answers a fresh start opens with — no chips, the brand book's region —
    // not for the chips this reset has just cleared.
    // ENG-1025 — the feeds screen is hidden now, so a reset ADDS the recommendation and never
    // unticks a feed the workspace already reads: a client cannot see, let alone undo, that change.
    suggestionFeedUrls: keepEnabledFeeds(
      recommendedUrls({ primaryBeats: [], audienceRegion: context.audience.inferred.region }, context),
      context,
    ),
    customFeedIds: current?.customFeedIds ?? [...fresh.customFeedIds],
  }
}

/**
 * ENG-1025 — every suggested feed the workspace holds switched ON stays ticked. Setup no longer shows
 * the feeds step, so no draft path (a reset, a browser-restored draft from before the step was
 * hidden) may switch one off behind the client's back.
 */
export function keepEnabledFeeds(urls: readonly string[], context: Pick<RoutineSetupContext, 'suggestions'>): string[] {
  const out = [...urls]
  for (const suggestion of context.suggestions) {
    if (suggestion.enabled && !out.includes(suggestion.feedUrl)) out.push(suggestion.feedUrl)
  }
  return out
}

/** Names for the feeds the draft says will be read, in the order the client sees them. */
export function draftFeedNames(draft: RoutineDraft, context: RoutineSetupContext): string[] {
  const wanted = new Set(draft.suggestionFeedUrls)
  const wantedCustom = new Set(draft.customFeedIds)
  return [
    ...draftSuggestions(draft, context).filter((s) => wanted.has(s.feedUrl)).map((s) => s.name),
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
    deadlineSilenceAction: draft.deadlineSilenceAction,
    preferClipReel: draft.preferClipReel,
    offLimits: draft.offLimits,
    offLimitsExtra: normalizeOffLimitsExtra(draft.offLimitsExtra),
    bannedBeats: draft.bannedBeats,
    // ENG-596 — the LICENSED ones only. Naming a read-only account here made the review claim a §8
    // permission that was never recorded, on the last screen before the client commits.
    // ENG-1034 — the accounts whose videos may be reposted: read, and not switched off.
    clearedFootageHandles: storableFootageAccounts(draft.clearedFootage)
      .filter((account) => account.readForIdeas && account.repostVideos !== false)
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
    audienceLabel: draft.audienceLabel,
    audienceRegion: draft.audienceRegion,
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
    deadline_silence_action: draft.deadlineSilenceAction,
    max_pieces: draft.maxPieces,
    weekend_max_pieces: draft.weekendMaxPieces,
    audience_label: draft.audienceLabel,
    audience_region: draft.audienceRegion,
    publish_enabled: draft.publishEnabled,
    prefer_clip_reel: draft.preferClipReel,
    off_limits: draft.offLimits,
    off_limits_extra: normalizeOffLimitsExtra(draft.offLimitsExtra),
    banned_beats: draft.bannedBeats,
    cleared_footage_accounts: storableFootageAccounts(draft.clearedFootage)
      .map((account) => ({
        handle: account.handle.trim(),
        // ENG-598 — sent explicitly. Omitting it would let the route's own default silently
        // re-platform a TikTok account to Instagram on every save.
        platform: account.platform ?? 'instagram',
        permission_note: account.permissionNote.trim() || undefined,
        read_for_ideas: account.readForIdeas,
        clips_allowed: account.clipsAllowed,
        ...(account.repostVideosTouched ? { repost_videos: account.repostVideos !== false } : {}),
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

// ─── ENG-639 — the unsaved draft survives leaving the page ──────────────────────────────────────

/**
 * Found 2026-09-14: Andre walked all six steps on Fintech Futures, set a beat, closed the tab, and
 * none of it reached the database — only "Add a publication" and the account check persist as you
 * go; everything else waited for the final Save. Four steps of answers, gone silently.
 *
 * The draft is kept in the BROWSER (`localStorage`, one key per workspace), not on the routine row:
 *   • it is the person's unsaved answers, not the workspace's state — a staff member's half-finished
 *     setup must not appear on the client's screen, and vice versa;
 *   • there is no routine row to hang it on before the first Save, and no schema change is needed;
 *   • nothing here is ever live: the morning cron reads the real columns only, and a draft can never
 *     create a routine, a plan or a run (ENG-603's first card is made by the Save, and only by it).
 *
 * The stored copy is stamped with a FINGERPRINT of what it was drafted against — the routine's
 * `updated_at`, or "no routine yet" — and is dropped when that changes: a routine saved from another
 * device since must not have stale answers laid back over it. It also expires, and any feed it
 * names that the workspace no longer offers is dropped rather than sent.
 */

export const ROUTINE_DRAFT_VERSION = 1
/** A week. Longer and a draft from a setup the client abandoned outlives the reason they left. */
export const ROUTINE_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

export function routineDraftStorageKey(workspaceId: string): string {
  return `a47:routine-draft:${workspaceId}`
}

/** What the draft was written against. Changes when the routine is saved anywhere. */
export function routineDraftFingerprint(context: Pick<RoutineSetupContext, 'routine'>): string {
  return context.routine ? `routine:${context.routine.updated_at}` : 'no-routine'
}

export interface StoredRoutineDraft {
  v: typeof ROUTINE_DRAFT_VERSION
  fingerprint: string
  savedAt: string
  draft: RoutineDraft
}

export function serializeRoutineDraft(
  draft: RoutineDraft,
  context: Pick<RoutineSetupContext, 'routine'>,
  now: Date,
): StoredRoutineDraft {
  return { v: ROUTINE_DRAFT_VERSION, fingerprint: routineDraftFingerprint(context), savedAt: now.toISOString(), draft }
}

/**
 * Every field optional: one the stored copy LACKS falls back to the baseline for that field. One
 * that is present and unreadable drops the whole copy — a value we cannot read is not laid over a
 * real default, and the page opens exactly as it would have with nothing stored.
 */
const storedFieldsSchema = z
  .object({
    primaryBeats: z.array(z.string()).optional(),
    bannedBeats: z.array(z.string()).optional(),
    suggestionFeedUrls: z.array(z.string()).optional(),
    customFeedIds: z.array(z.string()).optional(),
    offLimits: offLimitsSchema.optional(),
    offLimitsExtra: z.string().optional(),
    preferClipReel: z.boolean().optional(),
    // Bounded like the save schemas: a stale draft from a build with a higher ceiling must not
    // restore a number the route will refuse.
    maxPieces: z.number().int().min(1).max(MAX_PIECES_PER_DAY).optional(),
    weekendMaxPieces: z.number().int().min(0).max(MAX_PIECES_PER_DAY).optional(),
    clearedFootage: z
      .array(
        z.object({
          handle: z.string(),
          platform: z.enum(WATCHED_ACCOUNT_PLATFORMS).optional(),
          permissionNote: z.string(),
          readForIdeas: z.boolean(),
          clipsAllowed: z.boolean(),
          repostVideos: z.boolean().optional(),
          repostVideosTouched: z.boolean().optional(),
        }),
      )
      .optional(),
    timezone: z.string().optional(),
    morningTime: timeOfDaySchema.optional(),
    deadlineTime: timeOfDaySchema.optional(),
    slotTimes: z.array(timeOfDaySchema).optional(),
    deadlineSilenceAction: z.enum(DEADLINE_SILENCE_ACTIONS).optional(),
    publishEnabled: z.boolean().optional(),
    audienceLabel: z.string().min(1).max(AUDIENCE_LABEL_MAX_CHARS).optional(),
    audienceRegion: z.enum(AUDIENCE_REGIONS).optional(),
  })
  .partial()

const storedDraftSchema = z.object({
  v: z.literal(ROUTINE_DRAFT_VERSION),
  fingerprint: z.string(),
  savedAt: z.string(),
  draft: z.unknown(),
})

/**
 * The stored draft laid over the baseline, or `null` when it should not be used.
 *
 * `null` for: nothing stored, an unreadable copy, a different fingerprint (the routine was saved
 * since), or a copy older than {@link ROUTINE_DRAFT_MAX_AGE_MS}.
 */
export function restoreRoutineDraft(
  stored: unknown,
  context: RoutineSetupContext,
  baseline: RoutineDraft,
  now: Date,
): RoutineDraft | null {
  const envelope = storedDraftSchema.safeParse(stored)
  if (!envelope.success) return null
  if (envelope.data.fingerprint !== routineDraftFingerprint(context)) return null
  const savedAt = Date.parse(envelope.data.savedAt)
  if (!Number.isFinite(savedAt) || now.getTime() - savedAt > ROUTINE_DRAFT_MAX_AGE_MS) return null

  const fields = storedFieldsSchema.safeParse(envelope.data.draft)
  if (!fields.success) return null
  const kept = fields.data

  // A feed nothing offers is dropped, never sent: the save ignores a URL outside its allowlist, and a
  // custom feed id that has been deleted names nothing. The allowlist is the whole pool, not only
  // what the server listed — a feed the draft's own beat brought in (ENG-610) is offered too.
  const offered = new Set([
    ...context.suggestions.map((suggestion) => suggestion.feedUrl),
    ...ALL_FEED_SUGGESTIONS.map((suggestion) => suggestion.feedUrl),
  ])
  const owned = new Set(context.customFeeds.map((feed) => feed.id))

  return {
    ...baseline,
    ...kept,
    suggestionFeedUrls: keepEnabledFeeds(
      (kept.suggestionFeedUrls ?? baseline.suggestionFeedUrls).filter((url) => offered.has(url)),
      context,
    ),
    customFeedIds: [
      ...new Set([
        ...(kept.customFeedIds ?? baseline.customFeedIds).filter((id) => owned.has(id)),
        ...context.customFeeds.filter((feed) => feed.enabled).map((feed) => feed.id),
      ]),
    ],
    clearedFootage: withStoredChecks(kept.clearedFootage ?? baseline.clearedFootage, context.watchedAccountChecks),
  }
}

/** True when the draft differs from what the page would have opened with — i.e. there is work to keep. */
export function routineDraftIsDirty(draft: RoutineDraft, baseline: RoutineDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(baseline)
}
