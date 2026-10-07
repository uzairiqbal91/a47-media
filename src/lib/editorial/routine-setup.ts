/**
 * ENG-538 (ENG-529 U7) — everything "Set up my newsroom" reads, and the ONE save it performs.
 *
 * ── Why the save is one function and not four API calls ──
 * The interview produces four writes that belong to one decision: the routine row, the workspace's
 * feed subscriptions, the off-limits mirror inside the editorial guideline, and
 * `client_workspaces.primary_beats`. Four calls from the browser would mean four ways to end up
 * half set up, four spinners, and a client who cannot tell which half took. They are one PUT here,
 * and the result reports each part's outcome so a partial success is SHOWN rather than rounded up
 * to a tick.
 *
 * There is no transaction across them — PostgREST gives us none, and three of the four are
 * different tables with different write paths. So the ORDER is the guarantee instead: the routine
 * first, because it is the thing being created and everything else is a decoration on it; then the
 * beats, the feeds and the mirror, each of which is independently reportable and independently
 * re-runnable. Running the interview again with the same answers changes nothing (the routine is a
 * patch, the feed pass is a delta, and the mirror is remove-then-add) — so "save again" is always a
 * safe answer to a partial failure.
 *
 * ── This module is NODE-ONLY ──
 * `addWorkspaceFeed` probes a URL through `safeFetch` (`node:dns`, `undici`), and
 * `saveGuidelineInPlace` reaches the markdown renderers. Never import this from a client component
 * or from anything the agent tool registry can reach statically. The wizard imports
 * `routine-review.ts` and `off-limits.ts`, which are pure, and talks to this only through the API
 * route.
 *
 * ── Where the client's own words go, and what wraps them ──
 * Three fields here are typed by a client and can end up inside a model prompt. They are stored as
 * typed; this is the map of what reads them and what wrapping applies at that read:
 *
 *   • `off_limits_extra` — the free "anything else we should never cover" line. Its ONLY home is
 *     `section_3.banned_beats` in the editorial guideline (the routine's `off_limits` column is a
 *     `.strict()` schema of four booleans and cannot hold prose). That field reaches the writer
 *     inside the guideline markdown, which `workspace-context.ts:472-477` and
 *     `orchestrator.ts:636` embed in the system prompt UNWRAPPED — by existing design, since the
 *     guideline is the client's own rulebook rather than third-party text. There is therefore no
 *     read-time wrap to add on that path, so the containment is applied at the write instead:
 *     {@link normalizeOffLimitsExtra} collapses it to one line and caps it, and `stripPromptTags`
 *     removes the role/wrapper tags (`<system>`, `</master_lens>`, …) that would let a line close a
 *     block it is sitting inside. That strip runs to a fixed point, so the splice-forms-a-tag
 *     escape is closed here too.
 *
 *   • `primary_beats` — chips. Wrapped at read by `guided-questions.ts:317`
 *     (`wrapUserContent('client', …)`). NOT wrapped by `master-lens-generator.ts:328`,
 *     `interview-question-generator.ts:180` or `qa-lens-generator.ts:170`, which interpolate it into
 *     a `CLIENT METADATA` block directly. Those three predate this unit, but this unit WIDENS who
 *     can write the column — it was staff-only through `/api/clients/[workspaceId]` and is now
 *     reachable by a workspace's owner — so the shape is constrained at the write instead:
 *     {@link normalizePrimaryBeats} makes every chip a single line of at most
 *     {@link PRIMARY_BEAT_MAX_CHARS} characters, at most {@link PRIMARY_BEATS_MAX} of them, with the
 *     same tag strip. A multi-line instruction block is not representable. Wrapping those three
 *     read sites is still the right fix and is named in the PR as follow-up; this is the part U7
 *     can own.
 *
 *   • `permission_note` on a cleared footage account — the licence record for §8. Nothing puts it
 *     in a prompt today; the compositor (U4v) reads it as evidence, not as instructions. Any future
 *     reader that does must use `wrapUserContent('footage_permission', …)` and register that tag in
 *     `STRIPPED_TAG_NAMES`, or the wrap is decorative. Stored as typed, capped by
 *     `clearedFootageAccountSchema` at 2000 characters.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { stripPromptTags } from '@/lib/ai/prompt-safety'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { getCurrentLiveVersion } from '@/lib/clients/editorial-guideline-persistence'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { loadWorkspaceBeat } from '@/lib/agent/workspace-beat-loader'
import {
  addWorkspaceFeed,
  listWorkspaceFeeds,
  setWorkspaceFeedEnabled,
  type WorkspaceFeedSource,
} from '@/lib/feed/workspace-feeds'
import { ALL_FEED_SUGGESTIONS, recommendFeeds, type RecommendedFeed } from '@/lib/feed/recommend-feeds'
import { type RoutineFeedSuggestion } from '@/lib/feed/routine-feed-suggestions'
import { baselineSourceForFeedUrl } from '@/lib/feed/sources'
import { sourceSlugForFeedUrl } from '@/lib/feed/source-slug'
import type { EditorialRoutineRow } from '@/types/database'

import {
  isRoutineOffLimitsLine,
  mergeRoutineOffLimitsLines,
  ownBannedBeatLines,
  normalizeOffLimitsExtra,
  readRoutineOffLimitsExtra,
  sameBannedBeats,
} from './off-limits'
import { readStoredFootageAccounts, stampClearedFootageAccounts } from './footage-accounts'
import { normalizePrimaryBeats } from './primary-beats'
import {
  listRoutineChanges,
  recordRoutineChanges,
  type RoutineChangeEntry,
} from './routine-history'
import { getRoutineForWorkspace, upsertRoutine } from './routine-store'
import { listStoredWatchedAccountChecks, type StoredWatchedAccountCheck } from './watched-account-check-service'
import { inferBrandAudience, resolveBrandAudience, type BrandAudience } from './brand-audience'
import { publicationsFromTier1Note } from './tier1-publications'
import { offLimitsSchema, ROUTINE_DEFAULTS, type OffLimits, type RoutinePatch } from './types'

/** `section_3.banned_beats` — spelled once, because a typo here is a silently ignored patch key. */
const BANNED_BEATS_SECTION = 'section_3'
const BANNED_BEATS_FIELD = 'section_3.banned_beats'
/** Read-only context on step 2: the client's own note about which outlets they trust. */
const TIER1_SOURCES_SECTION = 'section_9'
const TIER1_SOURCES_FIELD = 'section_9.region_specific_tier1_sources'

export { readStoredFootageAccounts, stampClearedFootageAccounts } from './footage-accounts'
/**
 * Re-exported for the server. The definitions live in `primary-beats.ts` because the WIZARD needs
 * the two caps and this module reaches `node:dns` through `addWorkspaceFeed`'s SSRF-safe probe — a
 * value import of two numbers from here put that in the browser bundle and broke the build. Only
 * `npm run build` catches it; `tsc` and vitest are both green while it is true.
 */
export {
  normalizePrimaryBeats,
  PRIMARY_BEATS_MAX,
  PRIMARY_BEAT_MAX_CHARS,
} from './primary-beats'

// ─── Reading what the interview needs ────────────────────────────────────────────────────────────

/** A suggested feed plus whether this workspace already has it, so the UI matches nothing itself. */
export interface RoutineFeedSuggestionState extends RecommendedFeed {
  /** The `workspace_feed_sources` row id when this workspace has already added it. */
  feedId: string | null
  /** True when the workspace has it AND it is switched on. */
  enabled: boolean
}

export interface RoutineSetupContext {
  routine: EditorialRoutineRow | null
  /** `loadWorkspaceBeat` — the resolved beat, shown read-only. Null when there is no Master Lens. */
  beat: string | null
  primaryBeats: string[]
  suggestions: RoutineFeedSuggestionState[]
  /** Feeds this workspace added that are not on the suggestion list. */
  customFeeds: WorkspaceFeedSource[]
  /**
   * The PUBLICATIONS named in `section_9.region_specific_tier1_sources`, and only those. A hint on
   * step 2, never a source. Empty when the field names none — Fintech Futures' lists regulators
   * (ENG-638), and printing "FCA, PRA, EBA… they are not feeds" told a client nothing.
   */
  tier1Publications: string[]
  /**
   * ENG-641 — who this newsroom writes for, and where. `resolved` is what the morning will read:
   * the routine's saved answer when there is one, the inference otherwise. `inferred` is always
   * the inference, so the screen can offer "back to what your brand book says" after an edit.
   */
  audience: { resolved: BrandAudience; inferred: BrandAudience }
  hasGuideline: boolean
  /**
   * The client's OWN `banned_beats` lines — the routine's generated ones are filtered out.
   *
   * Shown read-only on the off-limits step so a client who saves sees every line that will end up
   * carrying their confirmation, rather than confirming a list they were never shown.
   */
  ownBannedBeats: string[]
  /**
   * The client's free "anything else we should never cover" line, read back out of the guideline.
   *
   * The guideline line is its only stored form, so this is what makes the edit path pre-fill. Null
   * when there is no line, or no guideline to hold one.
   */
  offLimitsExtra: string | null
  instagramConnected: boolean
  instagramUsername: string | null
  /** The publisher's own timezone if they set one, else the routine default. */
  suggestedTimezone: string
  /**
   * ENG-560 — what changed in these settings, newest first. Empty for a routine that does not
   * exist yet, and empty (never absent) when the read fails: the settings are what the client came
   * for, and a history panel must not be able to take the screen down with it.
   */
  history: RoutineChangeEntry[]
  /**
   * ENG-1008 — what the account check last said about each handle this workspace has checked,
   * newest first. The watch list's "Checked" badge reads this; before it, the badge lived only in
   * the browser for the sitting it was earned in, so every saved account showed "Not checked" on
   * the next visit. Empty (never absent) when the read fails.
   */
  watchedAccountChecks: StoredWatchedAccountCheck[]
}

/**
 * Everything the setup screen shows, in one round of reads.
 *
 * Reads THROW rather than degrading to empty. "We could not check whether you have a brand book" and
 * "you have no brand book" produce different screens and different saves, and the second is a lie
 * the client would only discover when a rule went missing. The one deliberate exception is
 * `loadWorkspaceBeat`, which already answers `null` for every failure by its own contract.
 */
export async function loadRoutineSetupContext(
  client: SupabaseClient,
  workspaceId: string,
): Promise<RoutineSetupContext> {
  const [routine, feeds, beat, workspace, guidelineVersion, brand] = await Promise.all([
    getRoutineForWorkspace(client, workspaceId),
    listWorkspaceFeeds(client, workspaceId),
    loadWorkspaceBeat(workspaceId, client),
    readWorkspaceBasics(client, workspaceId),
    getCurrentLiveVersion(client, { workspaceId }),
    // ENG-641 — the lens payload, for the audience inference. A READ: no image branding, and no
    // "generation ran without the approved guideline" alert for opening a settings screen.
    loadBrandIdentity(workspaceId, client, { withImageBranding: false, suppressGuidelineApprovalAlert: true })
      .then((identity) => identity.lensPayload)
      .catch((error: unknown) => {
        // The inference degrades to the brand book and the time zone; the screen still opens.
        console.warn('[routine-setup] lens unavailable for audience inference', { workspaceId, error: (error as Error).message })
        return null
      }),
  ])

  // The history's only dependency is `routine.id`, which the `Promise.all` above already resolved —
  // it does not depend on the Instagram read, and running them in series added two serial hops to
  // every settings load, including the reload `addFeed` performs while the client is on step 2 with
  // no history on screen.
  const [instagram, history, watchedAccountChecks] = await Promise.all([
    readInstagramConnection(client, workspaceId),
    routine ? listRoutineChanges(client, routine.id) : Promise.resolve([]),
    listStoredWatchedAccountChecks(client, workspaceId),
  ])
  const suggestionSlugs = new Map<string, WorkspaceFeedSource>()
  for (const feed of feeds) suggestionSlugs.set(feed.source_slug, feed)

  const payload = (guidelineVersion?.json_payload ?? null) as GuidelinePayloadShape | null
  const storedBannedBeats = readFieldValue(payload, BANNED_BEATS_SECTION, BANNED_BEATS_FIELD)
  const tier1Hint = readFieldValue(payload, TIER1_SOURCES_SECTION, TIER1_SOURCES_FIELD)
  const tier1Publications = publicationsFromTier1Note(typeof tier1Hint === 'string' ? tier1Hint : null)
  const inferredAudience = inferBrandAudience({
    lensPayload: brand,
    guidelinePayload: payload as Record<string, unknown> | null,
    timezone: routine?.timezone ?? workspace.publisherTimezone ?? ROUTINE_DEFAULTS.timezone,
  })
  const audience = { resolved: resolveBrandAudience(routine, inferredAudience), inferred: inferredAudience }

  // ENG-610 (U3) — the list is BUILT for this brand: its region (U2), its beat, the publications
  // its book names, all from the verified catalogue (U1). Matched to the rows the workspace already
  // holds by SLUG, so a paper the client pasted by hand that is also a catalogue feed shows as one
  // ticked recommendation, not as a duplicate under "Publications you added".
  const recommended = recommendFeeds({
    region: audience.resolved.region,
    beat,
    primaryBeats: workspace.primaryBeats,
    tier1Publications,
  })
  // Every catalogue feed the workspace holds is on the screen whether or not today's recommendation
  // names it — this is the screen that switches a row off, so a row cannot be hidden from it.
  const recommendedSlugs = new Set(recommended.map(slugForSuggestion))
  const heldUnlisted: RecommendedFeed[] = ALL_FEED_SUGGESTIONS.filter(
    (suggestion) => !recommendedSlugs.has(slugForSuggestion(suggestion)) && suggestionSlugs.has(slugForSuggestion(suggestion)),
  ).map((suggestion) => ({ ...suggestion, recommended: false, reason: suggestion.note, why: 'available' }))

  const suggestions: RoutineFeedSuggestionState[] = [...recommended, ...heldUnlisted].map((suggestion) => {
    const existing = suggestionSlugs.get(slugForSuggestion(suggestion))
    return {
      ...suggestion,
      feedId: existing?.id ?? null,
      enabled: existing?.enabled ?? false,
    }
  })

  // The split is by the POOL, not by today's list: a row is a suggestion when the catalogue knows
  // its slug and "a publication you added" otherwise, so it sits in the same list on every visit.
  const poolSlugs = new Set(ALL_FEED_SUGGESTIONS.map(slugForSuggestion))
  const customFeeds = feeds.filter((feed) => !poolSlugs.has(feed.source_slug))

  return {
    routine,
    beat,
    primaryBeats: workspace.primaryBeats,
    suggestions,
    customFeeds,
    tier1Publications,
    audience,
    hasGuideline: guidelineVersion !== null,
    ownBannedBeats: ownBannedBeatLines(storedBannedBeats),
    offLimitsExtra: readRoutineOffLimitsExtra(storedBannedBeats),
    instagramConnected: instagram.connected,
    instagramUsername: instagram.username,
    suggestedTimezone: workspace.publisherTimezone ?? ROUTINE_DEFAULTS.timezone,
    history,
    watchedAccountChecks,
  }
}

/**
 * The slug `addWorkspaceFeed` will store for a suggestion — the same expression it uses, so a
 * suggestion that is also a baseline source matches the row the cron already writes under.
 *
 * Computed rather than compared by URL: `workspace_feed_sources.feed_url` holds the FINAL url after
 * redirects, which is not always the URL that was submitted, and matching on the submitted one
 * would show a client an unticked suggestion for a feed they already read.
 */
function slugForSuggestion(suggestion: RoutineFeedSuggestion): string {
  return baselineSourceForFeedUrl(suggestion.feedUrl)?.id ?? sourceSlugForFeedUrl(suggestion.feedUrl)
}

interface GuidelinePayloadShape {
  sections?: Record<string, { fields?: Record<string, { value?: unknown }> }>
}

function readFieldValue(
  payload: GuidelinePayloadShape | null,
  sectionId: string,
  fieldKey: string,
): unknown {
  return payload?.sections?.[sectionId]?.fields?.[fieldKey]?.value
}

async function readWorkspaceBasics(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ primaryBeats: string[]; createdBy: string | null; publisherTimezone: string | null }> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('id, primary_beats, created_by')
    .eq('id', workspaceId)
    .maybeSingle()

  if (error) throw new Error(`client_workspaces read failed: ${error.message}`)
  const row = (data ?? null) as { primary_beats?: unknown; created_by?: string | null } | null
  if (!row) throw new Error(`workspace ${workspaceId} not found`)

  const primaryBeats = Array.isArray(row.primary_beats)
    ? row.primary_beats.filter((beat): beat is string => typeof beat === 'string')
    : []

  let publisherTimezone: string | null = null
  if (row.created_by) {
    const publisher = await client
      .from('publishers')
      .select('id, timezone')
      .eq('id', row.created_by)
      .maybeSingle()
    // A missing publisher row or an unreadable one is not a reason to fail the whole screen — the
    // routine default is a correct answer, just a less personal one.
    const tz = (publisher.data as { timezone?: string | null } | null)?.timezone
    publisherTimezone = typeof tz === 'string' && tz.trim() ? tz.trim() : null
  }

  return { primaryBeats, createdBy: row.created_by ?? null, publisherTimezone }
}

/**
 * Is Instagram connected for this workspace?
 *
 * `maybeSingle()` raises on duplicates rather than answering "one of them", so a workspace that
 * somehow holds two Instagram rows surfaces as a failure to read — NOT as "not connected", which
 * would send a client to reconnect an account that is already connected twice.
 */
async function readInstagramConnection(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ connected: boolean; username: string | null }> {
  const { data, error } = await client
    .from('social_connections')
    .select('platform, connected, platform_username')
    .eq('client_workspace_id', workspaceId)
    .eq('platform', 'instagram')
    .maybeSingle()

  if (error) throw new Error(`social_connections read failed: ${error.message}`)
  const row = (data ?? null) as { connected?: boolean; platform_username?: string | null } | null
  return {
    connected: row?.connected === true,
    username: row?.platform_username?.trim() || null,
  }
}

// ─── Normalising what the client typed ───────────────────────────────────────────────────────────

// ─── The save ────────────────────────────────────────────────────────────────────────────────────

export type RoutineSetupAnswers = SaveRoutineSetupParams['routine']

export interface SaveRoutineSetupParams {
  workspaceId: string
  actorUserId: string
  /** For the guideline's confirmation stamp. Best effort; the id is the record. */
  actorDisplayName?: string | null
  /**
   * The routine's answers. The watch list arrives as the CLIENT's answers (`stampClearedFootageAccounts`'
   * input), not as the stored shape: a switch the person did not touch is absent, and the stored
   * value is carried over when the list is stamped (ENG-1034).
   */
  routine: Omit<RoutinePatch, 'cleared_footage_accounts'> & {
    cleared_footage_accounts?: Parameters<typeof stampClearedFootageAccounts>[0]
  }
  primaryBeats: readonly string[]
  offLimitsExtra: string | null
  /** ENG-644 — the brand book's own "never cover" lines as step 4 leaves them; absent = keep stored. */
  bannedBeats?: readonly string[]
  /** The suggestions that should be ON. Everything else on the suggestion list is switched off. */
  suggestionFeedUrls: readonly string[]
  /** Ids of the workspace's non-suggestion feeds that should be ON. */
  customFeedIds: readonly string[]
  /**
   * ENG-560 — the client ran the interview from the top rather than editing one answer.
   *
   * Recorded as its own history row, because a reset produces a BURST of `setting_changed` rows and
   * without a marker the history reads as a dozen unrelated edits made in the same second.
   */
  wasReset?: boolean
  now?: Date
}

export type FeedChange =
  | { name: string; action: 'added' | 'enabled' | 'disabled' }
  | { name: string; action: 'failed'; reason: string }

/**
 * Three states, not a boolean.
 *
 * `unchanged` and `failed` are different answers and a boolean collapses them into the same `false`
 * — the shape where a settings screen reports "nothing to do" for a write that was refused.
 */
export type PrimaryBeatsOutcome = 'written' | 'unchanged' | 'failed'

export type GuidelineMirrorOutcome =
  | { status: 'mirrored'; lines: number; ownLinesBefore?: string[]; ownLinesAfter?: string[] }
  | { status: 'unchanged' }
  | { status: 'no_guideline' }
  | { status: 'failed'; reason: string }

export type SaveRoutineSetupResult =
  | {
      ok: true
      routine: EditorialRoutineRow
      feedChanges: FeedChange[]
      guideline: GuidelineMirrorOutcome
      primaryBeats: PrimaryBeatsOutcome
    }
  | { ok: false; reason: 'routine_archived' }

/**
 * The one save.
 *
 * The routine is written FIRST and a refusal there aborts everything: an archived routine is
 * terminal, and adding feeds and rewriting a brand book for a routine that will never run is work
 * nobody asked for and a set of changes nobody would think to undo.
 *
 * Everything after it is reported, not thrown. A feed that would not answer, a guideline held by a
 * concurrent editor and a beats column that did not move are all states the client can act on, and
 * none of them is a reason to tell somebody their newsroom was not set up when it was.
 */
export async function saveRoutineSetup(
  client: SupabaseClient,
  params: SaveRoutineSetupParams,
): Promise<SaveRoutineSetupResult> {
  const now = params.now ?? new Date()

  const stored = await getRoutineForWorkspace(client, params.workspaceId)
  const { cleared_footage_accounts: incomingAccounts, ...answers } = params.routine
  const patch: RoutinePatch = {
    ...answers,
    ...(incomingAccounts
      ? {
          cleared_footage_accounts: stampClearedFootageAccounts(
            incomingAccounts,
            // Read leniently. This column is REPLACED wholesale, so one stored entry the strict
            // schema rejects would drop every prior stamp and re-attribute the whole licence
            // record to whoever opened the settings — see `footage-accounts.ts`.
            readStoredFootageAccounts(stored?.cleared_footage_accounts),
            params.actorUserId,
            now,
          ),
        }
      : {}),
  }

  const upserted = await upsertRoutine(client, params.workspaceId, patch, params.actorUserId)
  if (!upserted.ok) return { ok: false, reason: upserted.reason }

  // ENG-560 — the marker row, AFTER the upsert so a refused save records no reset. `upsertRoutine`
  // has already written one `setting_changed` row per answer the reset actually moved; this says
  // why they arrived together. Best-effort like every other history write.
  if (params.wasReset) {
    await recordRoutineChanges(client, {
      routineId: upserted.routine.id,
      workspaceId: params.workspaceId,
      eventType: 'routine_reset',
      actorKind: 'human',
      actorUserId: params.actorUserId,
      // CLIENT-ASSERTED, and recorded as such. Nothing on the server observes that the interview
      // was run from the top — the flag is a boolean in a request body, so `curl` can stamp "setup
      // was run again" onto an ordinary one-field edit of a table whose purpose is to make an
      // unattended agent auditable. Marking the claim is the honest floor; deriving it server-side
      // (comparing the incoming answers against ROUTINE_DEFAULTS) is the real fix and is not this
      // change.
      payload: { source: 'client_asserted' },
    })
  }

  // The four booleans as they now stand ON THE ROW, not as they arrived in the patch: the patch is
  // partial and `off_limits` is shallow-merged, so the row is the only place that knows the answer
  // to "what is off limits now". Mirroring the patch would drop any class the client did not touch.
  const offLimits: OffLimits = offLimitsSchema.parse(upserted.routine.off_limits ?? {})

  // Reported, never thrown. The routine is already written by this point, so a failure here is a
  // PARTIAL success, and a 500 would tell the client their newsroom was not set up when it was.
  let primaryBeats: PrimaryBeatsOutcome
  try {
    primaryBeats = (await writePrimaryBeats(
      client,
      params.workspaceId,
      params.primaryBeats,
      params.actorUserId,
    ))
      ? 'written'
      : 'unchanged'
  } catch (err) {
    console.error('[routine-setup] primary_beats write failed', err)
    primaryBeats = 'failed'
  }

  const feedChanges = await applyFeedDelta(client, {
    workspaceId: params.workspaceId,
    actorUserId: params.actorUserId,
    suggestionFeedUrls: params.suggestionFeedUrls,
    customFeedIds: params.customFeedIds,
  })

  const guideline = await mirrorOffLimitsToGuideline(client, {
    workspaceId: params.workspaceId,
    offLimits,
    extra: params.offLimitsExtra,
    ownLines: params.bannedBeats,
    actorUserId: params.actorUserId,
    actorDisplayName: params.actorDisplayName ?? null,
  })

  // ENG-644 — a rule removed from or added to the brand book on step 4 is a change the client made,
  // and the history panel promises to list every one. One row for the list, before and after.
  if (guideline.status === 'mirrored' && guideline.ownLinesBefore && guideline.ownLinesAfter) {
    await recordRoutineChanges(client, {
      routineId: upserted.routine.id,
      workspaceId: params.workspaceId,
      eventType: 'setting_changed',
      actorKind: 'human',
      actorUserId: params.actorUserId,
      changes: [{ field: 'banned_beats', before: guideline.ownLinesBefore, after: guideline.ownLinesAfter }],
    })
  }

  // ENG-560 review finding — FEEDS ARE THE CHANGE ANDRE ASKED ABOUT.
  //
  // The history panel says "every setting you change is listed here", and `applyFeedDelta` wrote
  // nothing to it. A client who added two publications and dropped one opened the history and read
  // "No changes recorded yet" — about the exact action they had just taken, and the one the whole
  // unit was built for ("if I want to add sources or take out sources").
  //
  // One row for the whole delta rather than one per feed: adding four publications in a single save
  // is one decision a client made, and four lines would bury the deadline change beside it. The
  // migration header already names `'feeds'` as an example field value; this is what writes it.
  const effectiveFeedChanges = feedChanges.filter((change) => change.action !== 'failed')
  if (effectiveFeedChanges.length > 0) {
    await recordRoutineChanges(client, {
      routineId: upserted.routine.id,
      workspaceId: params.workspaceId,
      eventType: 'setting_changed',
      actorKind: 'human',
      actorUserId: params.actorUserId,
      changes: [
        {
          field: 'feeds',
          before: null,
          after: effectiveFeedChanges.map((change) => `${change.action}: ${change.name}`),
        },
      ],
    })
  }

  return { ok: true, routine: upserted.routine, feedChanges, guideline, primaryBeats }
}

/**
 * Write `client_workspaces.primary_beats`, and only when it actually changed.
 *
 * ── Why not the existing PATCH endpoint ──
 * `/api/clients/[workspaceId]` goes through `createStaffWorkspaceSession` — it is STAFF-ONLY, and
 * the house rule is that a client-facing route never delegates to the staff-only helper. This is
 * the same validation that route applies (an array of strings, trimmed, empties dropped) plus the
 * shape constraint the module docblock explains, written through the service client the caller has
 * already reauthorised the human actor against.
 *
 * `updated_by` is stamped so the column has an author, which is what the staff route's audit log
 * would otherwise have provided. `primary_beats` is not in `PROTECTED_FIELDS`, so that route writes
 * no audit row for it either — this is not a downgrade.
 *
 * @returns true when a write was actually made.
 */
async function writePrimaryBeats(
  client: SupabaseClient,
  workspaceId: string,
  incoming: readonly string[],
  actorUserId: string,
): Promise<boolean> {
  const next = normalizePrimaryBeats(incoming)

  const { data, error } = await client
    .from('client_workspaces')
    .select('id, primary_beats')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`client_workspaces read failed: ${error.message}`)

  const current = Array.isArray((data as { primary_beats?: unknown } | null)?.primary_beats)
    ? ((data as { primary_beats: unknown[] }).primary_beats.filter(
        (beat): beat is string => typeof beat === 'string',
      ) as string[])
    : []

  // An unchanged list is not written. A no-op write would still move `updated_by` and `updated_at`,
  // which is how a settings screen that is merely OPENED starts looking like a settings screen that
  // was changed.
  if (current.length === next.length && current.every((beat, i) => beat === next[i])) return false

  const update = await client
    .from('client_workspaces')
    .update({ primary_beats: next, updated_by: actorUserId })
    .eq('id', workspaceId)
  if (update.error) throw new Error(`primary_beats write failed: ${update.error.message}`)
  return true
}

/**
 * Bring the workspace's feed subscriptions to the state the interview asked for.
 *
 * Suggestions are handled by SLUG, not by row id: a suggestion the client ticks may not exist as a
 * row yet, and the row it will become is identified by the slug `addWorkspaceFeed` derives. Custom
 * feeds are handled by id, because the client added them by hand through the feeds route and there
 * is nothing to match them against.
 *
 * A feed that cannot be added is reported and the save continues. The alternative — failing the
 * whole save because Gulf News was down for thirty seconds — would throw away a completed interview
 * over something the client cannot fix and does not need to wait for.
 */
async function applyFeedDelta(
  client: SupabaseClient,
  args: {
    workspaceId: string
    actorUserId: string
    suggestionFeedUrls: readonly string[]
    customFeedIds: readonly string[]
  },
): Promise<FeedChange[]> {
  const changes: FeedChange[] = []
  const wanted = new Set(args.suggestionFeedUrls)
  const wantedCustom = new Set(args.customFeedIds)

  const feeds = await listWorkspaceFeeds(client, args.workspaceId)
  const bySlug = new Map(feeds.map((feed) => [feed.source_slug, feed]))
  // ENG-610 — the allowlist is the recommender's whole pool: the hand-written UAE list plus every
  // live catalogue feed, each verified with the ingest User-Agent before it was written down. A
  // ticked URL is looked up here, never fetched from the request body.
  const allowlistBySlug = new Map(ALL_FEED_SUGGESTIONS.map((suggestion) => [slugForSuggestion(suggestion), suggestion]))
  const wantedSlugs = new Set<string>()
  for (const suggestion of ALL_FEED_SUGGESTIONS) {
    if (wanted.has(suggestion.feedUrl)) wantedSlugs.add(slugForSuggestion(suggestion))
  }

  // Ticked suggestions the workspace does not hold yet are ADDED.
  for (const slug of wantedSlugs) {
    if (bySlug.has(slug)) continue
    const suggestion = allowlistBySlug.get(slug)!
    const added = await addWorkspaceFeed(client, {
      workspaceId: args.workspaceId,
      name: suggestion.name,
      feedUrl: suggestion.feedUrl,
      homepageUrl: suggestion.homepageUrl,
      tier: suggestion.tier,
      jurisdiction: suggestion.jurisdiction,
      createdBy: args.actorUserId,
    })
    changes.push(
      added.ok
        ? { name: suggestion.name, action: 'added' }
        : { name: suggestion.name, action: 'failed', reason: added.reason },
    )
  }

  // Every row the workspace holds sits on the screen in exactly one list — as a suggestion (by
  // slug) or under "Publications you added" (by id) — so each is wanted by one of the two, or off.
  // ⚠ Deciding per ROW rather than per allowlist entry is what stops a paper the client pasted
  // months ago, which the catalogue also knows but this brand's screen did not list, from being
  // switched off by a save that never mentioned it.
  for (const feed of feeds) {
    const desired = wantedSlugs.has(feed.source_slug) || wantedCustom.has(feed.id)
    if (feed.enabled === desired) continue
    // Named as the screen named it: the allowlist's name for a suggestion, the row's for a paper
    // the client added and named themselves.
    const name = allowlistBySlug.get(feed.source_slug)?.name ?? feed.name
    changes.push(await flipFeed(client, args.workspaceId, feed.id, name, desired))
  }

  return changes
}

/**
 * Switch one feed on or off, reporting a store failure rather than throwing it.
 *
 * The routine is already saved by the time this runs, so a thrown error here would report a failed
 * interview for a routine that exists — and the client would run it again to fix something that was
 * never broken.
 */
async function flipFeed(
  client: SupabaseClient,
  workspaceId: string,
  feedId: string,
  name: string,
  enabled: boolean,
): Promise<FeedChange> {
  try {
    await setWorkspaceFeedEnabled(client, { workspaceId, feedId, enabled })
    return { name, action: enabled ? 'enabled' : 'disabled' }
  } catch (err) {
    console.error('[routine-setup] feed enable/disable failed', err)
    return {
      name,
      action: 'failed',
      reason: enabled
        ? 'We could not switch it back on. Try saving again in a moment.'
        : 'We could not switch it off. Try saving again in a moment.',
    }
  }
}

/**
 * Write the routine's off-limits classes into `section_3.banned_beats`.
 *
 * ── Through the guideline saver, not a direct UPDATE ──
 * The saver is what makes this an audited change rather than a jsonb overwrite: it CASes on the
 * version (`id` + `version` + `is_current`), bumps the version so the "changes awaiting approval"
 * indicator lights, re-renders both markdown snapshots so the stored document cannot disagree with
 * its payload, and transitions the field's marker. A hand-rolled update would do none of those and
 * would be indistinguishable from a corrupted row afterwards.
 *
 * ── Why `am_inline` ──
 * The edit source is what the marker transition reads, and `am_inline` stamps `confirmed by AM` —
 * a claim that a named human vouched for the field's contents. That claim is true here and only
 * because of a UI decision: the off-limits step shows the workspace's EXISTING `banned_beats` lines
 * read-only beside the four toggles, so the person saving has seen every line the marker will cover.
 * If that read-only block is ever removed, this must drop to `editSource: 'system'` — a machine
 * write that preserves whatever marker the field already carried — because the confirmation would
 * then be a rubber stamp on lines nobody was shown.
 *
 * ── Nothing is written when nothing changed ──
 * The mirror is recomputed from scratch every save, so an unchanged answer produces an identical
 * list. Writing it anyway would bump the version and re-light "awaiting approval" every time
 * somebody opened the settings and pressed save.
 */
export async function mirrorOffLimitsToGuideline(
  client: SupabaseClient,
  args: {
    workspaceId: string
    offLimits: OffLimits
    extra: string | null
    /** ENG-644 — the client's own lines as step 4 leaves them; undefined keeps what is stored. */
    ownLines?: readonly string[]
    actorUserId: string
    actorDisplayName: string | null
  },
): Promise<GuidelineMirrorOutcome> {
  const version = await getCurrentLiveVersion(client, { workspaceId: args.workspaceId })
  if (!version) return { status: 'no_guideline' }

  const payload = (version.json_payload ?? null) as GuidelinePayloadShape | null
  const existing = readFieldValue(payload, BANNED_BEATS_SECTION, BANNED_BEATS_FIELD)

  // The free line is stripped of role/wrapper tags HERE, at the boundary where it stops being a form
  // field and becomes part of a document that reaches a model prompt unwrapped. See the module
  // docblock: there is no read-time wrap on the guideline path to add it to. The client's own
  // lines cross the same boundary and get the same strip.
  const extra = normalizeOffLimitsExtra(args.extra)
  const ownLines = args.ownLines?.map((line) => stripPromptTags(line.trim())).filter(Boolean)
  const next = mergeRoutineOffLimitsLines(
    existing,
    args.offLimits,
    extra ? stripPromptTags(extra) : null,
    ownLines,
  )

  if (sameBannedBeats(existing, next)) return { status: 'unchanged' }
  const ownLinesBefore = ownBannedBeatLines(existing)
  const ownLinesAfter = ownBannedBeatLines(next)
  const ownLinesChanged = !sameBannedBeats(ownLinesBefore, ownLinesAfter)

  const saved = await saveGuidelineInPlace(client, {
    versionId: version.id,
    jsonPayloadPatch: {
      sections: { [BANNED_BEATS_SECTION]: { fields: { [BANNED_BEATS_FIELD]: { value: next } } } },
    } as never,
    // `version`, not `version_number`: the former is the optimistic-lock counter the saver bumps on
    // every in-place save, the latter is the document's own number and barely moves. Passing the
    // wrong one makes every save come back `stale` (see `company-facts-merge.ts`).
    expectedVersion: version.version,
    editSource: 'am_inline',
    actor: { userId: args.actorUserId, displayName: args.actorDisplayName },
  })

  if (saved.status === 'ok') {
    return {
      status: 'mirrored',
      lines: next.filter(isRoutineOffLimitsLine).length,
      ...(ownLinesChanged ? { ownLinesBefore, ownLinesAfter } : {}),
    }
  }
  return { status: 'failed', reason: saved.status }
}
