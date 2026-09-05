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
import { getCurrentLiveVersion } from '@/lib/clients/editorial-guideline-persistence'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { loadWorkspaceBeat } from '@/lib/agent/workspace-beat-loader'
import {
  addWorkspaceFeed,
  listWorkspaceFeeds,
  setWorkspaceFeedEnabled,
  type WorkspaceFeedSource,
} from '@/lib/feed/workspace-feeds'
import {
  ROUTINE_FEED_SUGGESTIONS,
  ROUTINE_FEEDS_NOT_AVAILABLE,
  type RoutineFeedSuggestion,
} from '@/lib/feed/routine-feed-suggestions'
import { baselineSourceForFeedUrl } from '@/lib/feed/sources'
import { sourceSlugForFeedUrl } from '@/lib/feed/source-slug'
import type { EditorialRoutineRow } from '@/types/database'

import {
  isRoutineOffLimitsLine,
  mergeRoutineOffLimitsLines,
  normalizeOffLimitsExtra,
  readRoutineOffLimitsExtra,
  sameBannedBeats,
} from './off-limits'
import { getRoutineForWorkspace, upsertRoutine } from './routine-store'
import {
  clearedFootageAccountsSchema,
  offLimitsSchema,
  ROUTINE_DEFAULTS,
  type ClearedFootageAccount,
  type OffLimits,
  type RoutinePatch,
} from './types'

/** `section_3.banned_beats` — spelled once, because a typo here is a silently ignored patch key. */
const BANNED_BEATS_SECTION = 'section_3'
const BANNED_BEATS_FIELD = 'section_3.banned_beats'
/** Read-only context on step 2: the client's own note about which outlets they trust. */
const TIER1_SOURCES_SECTION = 'section_9'
const TIER1_SOURCES_FIELD = 'section_9.region_specific_tier1_sources'

/** A beat is a topic label, not a paragraph. */
export const PRIMARY_BEAT_MAX_CHARS = 60
export const PRIMARY_BEATS_MAX = 12

// ─── Reading what the interview needs ────────────────────────────────────────────────────────────

/** A suggested feed plus whether this workspace already has it, so the UI matches nothing itself. */
export interface RoutineFeedSuggestionState extends RoutineFeedSuggestion {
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
  unavailableFeeds: typeof ROUTINE_FEEDS_NOT_AVAILABLE
  /** `section_9.region_specific_tier1_sources`, verbatim. A HINT on step 2, never a source. */
  tier1SourcesHint: string | null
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
  const [routine, feeds, beat, workspace, guidelineVersion] = await Promise.all([
    getRoutineForWorkspace(client, workspaceId),
    listWorkspaceFeeds(client, workspaceId),
    loadWorkspaceBeat(workspaceId, client),
    readWorkspaceBasics(client, workspaceId),
    getCurrentLiveVersion(client, { workspaceId }),
  ])

  const instagram = await readInstagramConnection(client, workspaceId)
  const suggestionSlugs = new Map<string, WorkspaceFeedSource>()
  for (const feed of feeds) suggestionSlugs.set(feed.source_slug, feed)

  const suggestions: RoutineFeedSuggestionState[] = ROUTINE_FEED_SUGGESTIONS.map((suggestion) => {
    const existing = suggestionSlugs.get(slugForSuggestion(suggestion))
    return {
      ...suggestion,
      feedId: existing?.id ?? null,
      enabled: existing?.enabled === true,
    }
  })

  const suggestionSlugSet = new Set(ROUTINE_FEED_SUGGESTIONS.map(slugForSuggestion))
  const customFeeds = feeds.filter((feed) => !suggestionSlugSet.has(feed.source_slug))

  const payload = (guidelineVersion?.json_payload ?? null) as GuidelinePayloadShape | null
  const storedBannedBeats = readFieldValue(payload, BANNED_BEATS_SECTION, BANNED_BEATS_FIELD)
  const tier1Hint = readFieldValue(payload, TIER1_SOURCES_SECTION, TIER1_SOURCES_FIELD)

  return {
    routine,
    beat,
    primaryBeats: workspace.primaryBeats,
    suggestions,
    customFeeds,
    unavailableFeeds: ROUTINE_FEEDS_NOT_AVAILABLE,
    tier1SourcesHint: typeof tier1Hint === 'string' && tier1Hint.trim() ? tier1Hint.trim() : null,
    hasGuideline: guidelineVersion !== null,
    ownBannedBeats: Array.isArray(storedBannedBeats)
      ? storedBannedBeats
          .filter((line): line is string => typeof line === 'string')
          .filter((line) => line.trim().length > 0 && !isRoutineOffLimitsLine(line))
      : [],
    offLimitsExtra: readRoutineOffLimitsExtra(storedBannedBeats),
    instagramConnected: instagram.connected,
    instagramUsername: instagram.username,
    suggestedTimezone: workspace.publisherTimezone ?? ROUTINE_DEFAULTS.timezone,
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

/**
 * Chips, not prose. See the module docblock for why the shape is constrained at the write.
 *
 * Deduplicated case-insensitively so "Fintech" and "fintech" do not both reach a `CLIENT METADATA`
 * line; the FIRST spelling wins, because it is the one the client typed first and the casing is
 * theirs.
 */
export function normalizePrimaryBeats(input: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of input) {
    if (typeof raw !== 'string') continue
    const beat = stripPromptTags(raw).replace(/\s+/g, ' ').trim().slice(0, PRIMARY_BEAT_MAX_CHARS)
    if (!beat) continue
    const key = beat.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(beat)
    if (out.length >= PRIMARY_BEATS_MAX) break
  }
  return out
}

/**
 * Stamp `added_by`/`added_at` on the cleared footage accounts, from the VERIFIED actor.
 *
 * Never from the request body: this list is the §8 licence record — "who claimed we have permission
 * to use this account's footage, and when" — and a stamp the client can send is a stamp that proves
 * nothing. An account already on the stored list keeps its ORIGINAL stamp, so re-saving the
 * interview does not rewrite history to whoever opened the settings last.
 */
export function stampClearedFootageAccounts(
  incoming: readonly { handle: string; permission_note?: string | null }[],
  stored: readonly ClearedFootageAccount[],
  actorUserId: string,
  now: Date,
): ClearedFootageAccount[] {
  const priorByHandle = new Map<string, ClearedFootageAccount>()
  for (const account of stored) priorByHandle.set(normalizeHandle(account.handle), account)

  const seen = new Set<string>()
  const out: ClearedFootageAccount[] = []
  for (const entry of incoming) {
    const handle = normalizeHandle(entry.handle)
    if (!handle || seen.has(handle)) continue
    seen.add(handle)
    const prior = priorByHandle.get(handle)
    out.push({
      platform: 'instagram',
      handle,
      permission_note: entry.permission_note?.trim() || undefined,
      added_by: prior?.added_by ?? actorUserId,
      added_at: prior?.added_at ?? now.toISOString(),
    })
  }
  return out
}

/** `@handle`, lowercase, no URL. The compositor matches on this string. */
function normalizeHandle(raw: string): string {
  const trimmed = raw.trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/\/+$/, '')
  const bare = trimmed.replace(/^@+/, '').trim().toLowerCase()
  if (!bare) return ''
  return `@${bare.slice(0, 60)}`
}

// ─── The save ────────────────────────────────────────────────────────────────────────────────────

export interface SaveRoutineSetupParams {
  workspaceId: string
  actorUserId: string
  /** For the guideline's confirmation stamp. Best effort; the id is the record. */
  actorDisplayName?: string | null
  routine: RoutinePatch
  primaryBeats: readonly string[]
  offLimitsExtra: string | null
  /** The suggestions that should be ON. Everything else on the suggestion list is switched off. */
  suggestionFeedUrls: readonly string[]
  /** Ids of the workspace's non-suggestion feeds that should be ON. */
  customFeedIds: readonly string[]
  now?: Date
}

export type FeedChange =
  | { name: string; action: 'added' | 'enabled' | 'disabled' }
  | { name: string; action: 'failed'; reason: string }

export type GuidelineMirrorOutcome =
  | { status: 'mirrored'; lines: number }
  | { status: 'unchanged' }
  | { status: 'no_guideline' }
  | { status: 'failed'; reason: string }

export type SaveRoutineSetupResult =
  | {
      ok: true
      routine: EditorialRoutineRow
      feedChanges: FeedChange[]
      guideline: GuidelineMirrorOutcome
      primaryBeatsWritten: boolean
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
  const storedAccounts = clearedFootageAccountsSchema.safeParse(
    stored?.cleared_footage_accounts ?? [],
  )
  const patch: RoutinePatch = {
    ...params.routine,
    ...(params.routine.cleared_footage_accounts
      ? {
          cleared_footage_accounts: stampClearedFootageAccounts(
            params.routine.cleared_footage_accounts,
            storedAccounts.success ? storedAccounts.data : [],
            params.actorUserId,
            now,
          ),
        }
      : {}),
  }

  const upserted = await upsertRoutine(client, params.workspaceId, patch, params.actorUserId)
  if (!upserted.ok) return { ok: false, reason: upserted.reason }

  // The four booleans as they now stand ON THE ROW, not as they arrived in the patch: the patch is
  // partial and `off_limits` is shallow-merged, so the row is the only place that knows the answer
  // to "what is off limits now". Mirroring the patch would drop any class the client did not touch.
  const offLimits: OffLimits = offLimitsSchema.parse(upserted.routine.off_limits ?? {})

  const primaryBeatsWritten = await writePrimaryBeats(
    client,
    params.workspaceId,
    params.primaryBeats,
    params.actorUserId,
  )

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
    actorUserId: params.actorUserId,
    actorDisplayName: params.actorDisplayName ?? null,
  })

  return { ok: true, routine: upserted.routine, feedChanges, guideline, primaryBeatsWritten }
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
  const suggestionSlugs = new Set(ROUTINE_FEED_SUGGESTIONS.map(slugForSuggestion))

  for (const suggestion of ROUTINE_FEED_SUGGESTIONS) {
    const existing = bySlug.get(slugForSuggestion(suggestion))
    const desired = wanted.has(suggestion.feedUrl)

    if (desired && !existing) {
      // The URL comes from the shipped allowlist, never from the request body — the probe is still
      // an outbound fetch, but it can only ever reach one of six addresses this repo verified.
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
      continue
    }

    if (!existing) continue
    if (existing.enabled === desired) continue
    await setWorkspaceFeedEnabled(client, {
      workspaceId: args.workspaceId,
      feedId: existing.id,
      enabled: desired,
    })
    changes.push({ name: suggestion.name, action: desired ? 'enabled' : 'disabled' })
  }

  for (const feed of feeds) {
    if (suggestionSlugs.has(feed.source_slug)) continue
    const desired = wantedCustom.has(feed.id)
    if (feed.enabled === desired) continue
    await setWorkspaceFeedEnabled(client, {
      workspaceId: args.workspaceId,
      feedId: feed.id,
      enabled: desired,
    })
    changes.push({ name: feed.name, action: desired ? 'enabled' : 'disabled' })
  }

  return changes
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
  // docblock: there is no read-time wrap on the guideline path to add it to.
  const extra = normalizeOffLimitsExtra(args.extra)
  const next = mergeRoutineOffLimitsLines(
    existing,
    args.offLimits,
    extra ? stripPromptTags(extra) : null,
  )

  if (sameBannedBeats(existing, next)) return { status: 'unchanged' }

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
    return { status: 'mirrored', lines: next.filter(isRoutineOffLimitsLine).length }
  }
  return { status: 'failed', reason: saved.status }
}
