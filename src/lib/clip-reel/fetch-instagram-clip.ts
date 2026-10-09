/**
 * ENG-535 U4v — fetch the licensed Instagram clip a "70/30" reel is built on, and decide whether it
 * may be used at all.
 *
 * ─── Which actor, and why ───
 *
 * `apify/instagram-reel-scraper` (`xMc5Ga1oCONPmWJIa`), NOT the `apify/instagram-scraper` this repo
 * already calls for brand-kit ingestion. Verified against the live Apify API on 2026-09-05, not
 * guessed: its input takes an array of usernames OR post/reel URLs in one field (`username`), and
 * its dataset rows carry `videoUrl` — the field the compositor needs. Both recorded responses are
 * committed under `__tests__/fixtures/`, so the parser is tested against real bytes.
 *
 * Measured cost (2026-09-05, FREE tier): $0.0033 for one reel by URL, $0.0056 for three by handle.
 * Every run is bounded and capped by `runActorBounded`, and every run's REAL `usageTotalUsd` is
 * recorded — including runs that produced nothing usable, because Apify billed those too.
 *
 * ─── ONE clearance gate ───
 *
 * {@link resolveFootageForPick} is the ONLY way footage enters this pipeline, and its
 * `clearedAccounts` argument is REQUIRED. A human-supplied clip is a branch of the same function,
 * not a bypass: the human's paste IS the licence decision, so it is recorded as such, but the typed
 * handle is still looked up on the list so a cleared account's permission note reaches the row.
 *
 * A missing or empty list clears NOTHING. That is the whole point and it is easy to get backwards:
 * an optional parameter that silently disables the gate when a caller forgets it, or a `null` jsonb
 * treated as "not configured, allow", is how an unlicensed clip ships.
 *
 * ⚠ This gate is for FOOTAGE inside a carousel or 70/30 piece. The morning's REPOSTED videos
 * (`clip_reel`) are a separate, wider path since ENG-1172: watch-list accounts with "repost videos"
 * on, then X and TikTok accounts found by topic search (credible accounts only, owner confirmed,
 * never one on the brand's never-repost list), every one watched against the brand, credited in the
 * caption, and approved by a person as a finished video (`video-topup.ts`, `video-hunt.ts`).
 *
 * ─── The owner is not who you asked for ───
 *
 * Measured: asking for @nasa's three most recent reels returned rows owned by `jeopardy`,
 * `astro_anil` and `nasajohnson`. Instagram collabs and reposts surface under the account you
 * queried, so clearing an account does not clear everything that appears on it. Clearance therefore
 * keys on the owner the actor REPORTS — and the parser deliberately has no `username` fallback for
 * the owner field, because that key holds the account that was QUERIED and reading it as the owner
 * is exactly this mistake with extra steps.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  SINGLE_POST_MAX_CHARGE_USD,
  fetchDatasetItems,
  instagramUsernameFromUrl,
  isApifyConfigured,
  runActorBounded,
} from '@/lib/ingest/apify'
import { SOCIAL_READ_UNCONFIGURED, socialVendorsConfigured } from '@/lib/ingest/monid-run'
import { hostMatchesSuffixes } from '@/lib/net/social-hosts'
import { downloadBoundedVideo } from '@/lib/net/download-bounded-video'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportCost, type CostAttribution } from '@/lib/ai/usage-meter'
import type { ClearedFootageAccount } from '@/lib/editorial/types'

/** The verified actor. */
export const INSTAGRAM_REEL_ACTOR = 'apify/instagram-reel-scraper'

/** OUR actor-run timeout, in seconds — never the actor's 20,000s default. */
export const CLIP_RUN_TIMEOUT_SECS = 90

/** How long we poll before aborting the run. Leaves room inside a 300s function for the compose. */
export const CLIP_WAIT_TIMEOUT_MS = 100_000

/** Reject a clip whose bytes exceed this. */
export const CLIP_MAX_BYTES = 80 * 1024 * 1024

/** A 70/30 reel is 10–30s. A much longer source is a sign the wrong post resolved. */
export const CLIP_MAX_SOURCE_SECONDS = 15 * 60

/** The floor a reel needs (playbook §2.7 item 11). Checked from metadata BEFORE downloading. */
export const CLIP_MIN_SOURCE_SECONDS = 10

/**
 * Instagram/Facebook media CDNs, and nothing else. The suffixes are the ones observed in the
 * recorded fixtures (`instagram.fvgo3-2.fna.fbcdn.net`, `scontent-muc2-1.cdninstagram.com`) plus the
 * apex domains. Matched through the shared {@link hostMatchesSuffixes} so this ALLOWLIST and the
 * social DENYLIST cannot drift apart in how they compare a host.
 */
export const INSTAGRAM_MEDIA_HOST_SUFFIXES = [
  'cdninstagram.com',
  'fbcdn.net',
  'instagram.com',
  'facebook.com',
] as const

export interface InstagramClip {
  videoUrl: string
  /** ENG-1212 — the separate sound track, when Instagram keeps one (the video file is then silent). */
  audioUrl?: string
  thumbnailUrl?: string
  /** The handle the ACTOR reports as the owner — never the account that was queried. */
  ownerHandle: string
  ownerName?: string
  caption?: string
  /** ISO 8601. */
  postedAt?: string
  durationSeconds?: number
  width?: number
  height?: number
}

/** A candidate from an account listing: a clip plus the permalink an operator can check. */
export interface InstagramReelCandidate extends InstagramClip {
  postUrl: string
}

export type FetchClipResult =
  | { ok: true; clip: InstagramReelCandidate; runId: string; costUsd: number | null }
  | { ok: false; reason: string; runId?: string; costUsd?: number | null; indeterminate?: boolean }

/**
 * One entry as it may actually arrive here.
 *
 * ENG-557 — deliberately looser than `ClearedFootageAccount`. Callers hand this function
 * `routine.cleared_footage_accounts` STRAIGHT OFF THE ROW: raw jsonb that never went through
 * `clearedFootageAccountSchema`, written by every previous version of the settings screen. The
 * schema's `.default(true)` makes `read_for_ideas` and `clips_allowed` required in its OUTPUT type,
 * which is right for a parsed value and wrong as a demand on an unparsed one.
 *
 * Only `handle` is required, because only `handle` is what this function matches on.
 */
export type ClearedFootageEntryLike = Omit<Partial<ClearedFootageAccount>, 'handle'> & {
  handle: string
}

/** The cleared list as the routine stores it. A bare handle list is accepted for convenience. */
export type ClearedFootageInput =
  | ReadonlyArray<ClearedFootageEntryLike | string>
  | null
  | undefined

/** Footage status as `daily_plan_items.material.footage.status` spells it. */
export type FootageStatus = 'none' | 'candidate' | 'fetched' | 'supplied' | 'unlicensed'

export interface ResolvedFootage {
  status: FootageStatus
  source_post_url?: string
  source_account?: string
  credit_line?: string
  licence_note?: string
  /** Present only for `fetched` / `supplied` — the two statuses that may reach the compositor. */
  clip?: InstagramClip
  /** Plain-language reason the card can show the client when nothing usable came back. */
  reason?: string
  /** True when an external effect's outcome is unknown; the caller escalates, never retries. */
  indeterminate?: boolean
}

/**
 * Ledger sink. Optional so the pure resolve path stays callable without a database.
 *
 * ENG-1141 — it also carries the action the spend served (`runId`, `planItemId`, `taskId`), written
 * on every row it records, and `onCost`, which hears each recorded figure (a morning totals its own).
 */
export interface CostSink extends Pick<CostAttribution, 'runId' | 'planItemId' | 'taskId' | 'onCost'> {
  service: SupabaseClient
  /**
   * The client workspace the spend is attributed to. `null` only for spend with no workspace at all
   * (ENG-843: Studio is staff-only and has none); the ledger column is nullable for that reason.
   */
  workspaceId: string | null
  actorUserId?: string | null
}

/** ENG-1141 — the attribution columns a sink adds to its ledger rows (only those it names). */
export function costSinkAttribution(sink: CostSink): Record<string, string> {
  return {
    ...(sink.runId ? { run_id: sink.runId } : {}),
    ...(sink.planItemId ? { plan_item_id: sink.planItemId } : {}),
    ...(sink.taskId ? { task_id: sink.taskId } : {}),
  }
}

/* ────────────────────────────── pure helpers ────────────────────────────── */

/** Lowercase, `@`-stripped, whitespace-trimmed. One spelling for every handle comparison here. */
export function normaliseHandle(handle: string | null | undefined): string {
  return (handle ?? '').trim().replace(/^@+/, '').toLowerCase()
}

/**
 * The cleared-list ENTRY for an owner, or null. One lookup, so the boolean and the permission note
 * can never disagree — before this there were two functions and only one of them filtered on
 * `platform`, so a TikTok entry's note could be stamped on an Instagram reel.
 */
export function clearedEntryFor(
  clearedAccounts: ClearedFootageInput,
  ownerHandle: string | null | undefined,
  platform = 'instagram',
): ClearedFootageEntryLike | { handle: string } | null {
  const owner = normaliseHandle(ownerHandle)
  if (!owner || !clearedAccounts?.length) return null
  for (const entry of clearedAccounts) {
    if (typeof entry === 'string') {
      if (normaliseHandle(entry) === owner) return { handle: owner }
      continue
    }
    if ((entry.platform ?? 'instagram').toLowerCase() !== platform.toLowerCase()) continue
    if (normaliseHandle(entry.handle) !== owner) continue
    // ENG-557 — being ON the list is no longer clip clearance.
    //
    // The list now carries two independent permissions per account: "read their posts for ideas"
    // (needs nothing) and "we may use their clips" (the §8 licence). Watching an account for story
    // ideas must not quietly license their video, and this is the one predicate every clip path
    // asks — `resolveFootageForPick`, the compositor's clearance gate and the morning pack all go
    // through it. Leaving it as membership would have granted a licence nobody claimed the moment
    // the first read-only handle was added.
    //
    // `!== false` rather than `=== true`: a legacy entry has no such key, `clearedFootageAccountSchema`
    // defaults it TRUE, and a raw object read straight off the row (this function accepts those)
    // must behave the same way rather than revoking a licence on a parse it never went through.
    if (entry.clips_allowed === false) continue
    // ENG-1034 — the team's takedown switch is honoured on every video path.
    if (entry.repost_videos === false) continue
    return entry
  }
  return null
}

/**
 * Is `ownerHandle` on the workspace's cleared list? A missing or empty list clears NOTHING — the
 * default is refuse, never allow.
 */
export function isClearedFootageAccount(
  clearedAccounts: ClearedFootageInput,
  ownerHandle: string | null | undefined,
  platform = 'instagram',
): boolean {
  return clearedEntryFor(clearedAccounts, ownerHandle, platform) !== null
}

/** The permission note recorded for a cleared owner, when the entry carries one. */
export function clearanceNoteFor(
  clearedAccounts: ClearedFootageInput,
  ownerHandle: string | null | undefined,
  platform = 'instagram',
): string | undefined {
  const entry = clearedEntryFor(clearedAccounts, ownerHandle, platform)
  return entry && 'permission_note' in entry ? entry.permission_note ?? undefined : undefined
}

/** The on-screen credit the playbook's T8 spec requires ("Video: @handle", small sans). */
export function creditLineFor(ownerHandle: string | null | undefined): string {
  const handle = normaliseHandle(ownerHandle)
  return handle ? `Video: @${handle}` : 'Video: source'
}

export function isInstagramMediaHost(url: string): boolean {
  return hostMatchesSuffixes(url, INSTAGRAM_MEDIA_HOST_SUFFIXES, { httpsOnly: true })
}

/**
 * True for an Instagram URL that names ONE POST.
 *
 * A profile URL (`instagram.com/nasa`) is not one: handing it to the actor returns whatever reel
 * that account lists first — the PINNED one, typically an evergreen promo — and composing it as
 * "the clip for this story" is a silent wrong answer rather than an error.
 * {@link listRecentReelsForAccount} is the only profile path.
 */
export function isInstagramPostUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (!/^(?:www\.)?instagram\.com$/i.test(parsed.hostname.replace(/\.$/, ''))) return false
    const segments = parsed.pathname.split('/').filter(Boolean).map((s) => s.toLowerCase())
    if (!segments.length) return false
    // `/p/<code>`, `/reel/<code>`, `/reels/<code>`, `/tv/<code>`
    if (['p', 'reel', 'reels', 'tv'].includes(segments[0])) return segments.length >= 2
    // `/share/reel/<code>`, `/s/<code>` — Instagram's own "Copy link" shapes.
    if (segments[0] === 'share') return segments.length >= 2
    if (segments[0] === 's') return segments.length >= 2
    // `/<handle>/reel/<code>` — the shape that names its owner.
    return segments.length >= 3 && ['p', 'reel', 'reels', 'tv'].includes(segments[1])
  } catch {
    return false
  }
}

/**
 * The owner handle carried IN a permalink, when it carries one. Delegates to the single reserved-path
 * list in `apify.ts` — a second list here is what read `share` as an account name.
 */
export function instagramHandleFromUrl(url: string): string | null {
  return instagramUsernameFromUrl(url)
}

/**
 * Read one actor row into our shape.
 *
 * Tolerant means ONE required field (`videoUrl`); it does not mean guessing. The alternate keys are
 * only the ones the recorded fixtures actually carry, because a fallback chain invented from
 * plausible spellings is untested by construction — and one of those invented fallbacks
 * (`username` for the OWNER) was actively wrong: that key holds the account that was queried.
 */
export function parseReelItem(row: unknown): InstagramReelCandidate | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const str = (key: string): string | undefined => {
    const value = r[key]
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }
  const num = (key: string): number | undefined => {
    const value = r[key]
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
  }

  const videoUrl = str('videoUrl')
  if (!videoUrl) return null
  // ENG-1212 — some posts keep the sound in a separate file (the picture-only `videoUrl` is silent).
  const audioUrl = str('audioUrl')

  const shortCode = str('shortCode')
  const postUrl = str('url') ?? str('inputUrl')
    ?? (shortCode ? `https://www.instagram.com/p/${shortCode}/` : undefined)
  if (!postUrl) return null

  const ownerHandle = normaliseHandle(str('ownerUsername'))
  if (!ownerHandle) return null

  return {
    videoUrl,
    ...(audioUrl ? { audioUrl } : {}),
    postUrl,
    ownerHandle,
    thumbnailUrl: str('displayUrl'),
    ownerName: str('ownerFullName'),
    caption: str('caption'),
    postedAt: str('timestamp'),
    durationSeconds: num('videoDuration'),
    // `originalWidth/Height` is the true media size; `dimensionsWidth/Height` is Instagram's display
    // box and is often 720x1280 for a 1080x1920 source. Prefer the truthful pair.
    width: num('originalWidth') ?? num('dimensionsWidth'),
    height: num('originalHeight') ?? num('dimensionsHeight'),
  }
}

/* ────────────────────────────── cost ledger ────────────────────────────── */

/**
 * Record what Apify actually charged.
 *
 * `external_id` is the APIFY RUN ID, per the table's `(provider, external_id)` unique index: that
 * index exists to dedupe on the PROVIDER's identifier, so a locally minted key would let the same
 * paid run be counted twice under two different local ids. `cost_usd` is the run's measured
 * `usageTotalUsd`, never a constant — including for runs that produced nothing usable, which Apify
 * billed all the same.
 */
export async function recordApifyCost(
  sink: CostSink | undefined,
  run: { runId: string; costUsd: number | null },
  operation: string,
): Promise<void> {
  if (!sink) return
  if (run.costUsd == null) {
    // A started run is billed whether or not we could read its price. No row would read as "free",
    // so staff are told instead (ENG-1041; the reconcile cron can backfill it from the run id).
    await reportOpsAlert(sink.service, {
      kind: 'apify_cost_unrecorded',
      dedupeKey: run.runId,
      message: `An Apify run (${operation}) finished but its cost could not be read, so it is not in the cost ledger.`,
      context: { runId: run.runId, operation, workspaceId: sink.workspaceId },
    })
    return
  }
  const { error } = await sink.service.from('workspace_cost_ledger').insert({
    client_workspace_id: sink.workspaceId,
    actor_user_id: sink.actorUserId ?? null,
    provider: 'apify',
    operation,
    cost_usd: run.costUsd,
    external_id: run.runId,
    ...costSinkAttribution(sink),
    basis: 'reported',
  })
  if (error && error.code !== '23505') {
    console.warn('[clip-reel] apify cost ledger write failed:', error.message)
  }
  if (!error) reportCost(sink, run.costUsd)
}

/* ────────────────────────────── Apify plumbing ────────────────────────────── */

interface ActorRows {
  items: unknown[]
  runId: string
  costUsd: number | null
  indeterminate: boolean
  status: string
}

async function runReelActor(usernames: string[], resultsLimit: number): Promise<ActorRows> {
  const run = await runActorBounded(
    INSTAGRAM_REEL_ACTOR,
    { username: usernames, resultsLimit, skipPinnedPosts: false },
    {
      timeoutSecs: CLIP_RUN_TIMEOUT_SECS,
      waitMs: CLIP_WAIT_TIMEOUT_MS,
      maxChargeUsd: SINGLE_POST_MAX_CHARGE_USD,
    },
  )

  if (run.status !== 'SUCCEEDED' || !run.datasetId) {
    return {
      items: [],
      runId: run.runId,
      costUsd: run.costUsd,
      indeterminate: run.indeterminate === true,
      status: run.status,
    }
  }
  // ENG-1041 — a dataset read that throws must not take the run's cost with it: both callers record
  // the cost from what this returns, so a throw here skipped the ledger row for a billed run.
  let items: unknown[]
  try {
    items = await fetchDatasetItems(run.datasetId)
  } catch (error) {
    console.warn('[clip-reel] dataset read failed:', error instanceof Error ? error.message : error)
    return { items: [], runId: run.runId, costUsd: run.costUsd, indeterminate: false, status: 'DATASET_READ_FAILED' }
  }
  return { items, runId: run.runId, costUsd: run.costUsd, indeterminate: false, status: run.status }
}

/* ────────────────────────────── public API ────────────────────────────── */

/**
 * Fetch ONE post/reel by permalink.
 *
 * Does NOT enforce clearance — it is also how an operator's pasted URL is inspected, and refusing
 * before we know the owner would mean never learning it. {@link resolveFootageForPick} is the gated
 * entry point, and it is the only one anything downstream may call.
 */
export async function fetchInstagramPostClip(
  input: { postUrl: string },
  sink?: CostSink,
): Promise<FetchClipResult> {
  const postUrl = input.postUrl?.trim()
  if (!postUrl) return { ok: false, reason: 'No post URL was given.' }
  if (!isInstagramPostUrl(postUrl)) {
    return {
      ok: false,
      reason: 'That is not a link to one Instagram post or reel — a profile link will not do.',
    }
  }
  if (!isApifyConfigured()) {
    return {
      ok: false,
      reason: socialVendorsConfigured()
        ? 'Clip fetching is not configured (APIFY_TOKEN is unset).'
        : SOCIAL_READ_UNCONFIGURED,
    }
  }

  let rows: ActorRows
  try {
    rows = await runReelActor([postUrl], 1)
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Instagram clip lookup failed' }
  }
  // Record the spend BEFORE judging the rows: a run that produced nothing usable still billed.
  await recordApifyCost(sink, rows, 'instagram_reel_fetch')

  if (rows.indeterminate) {
    if (sink) {
      await reportOpsAlert(sink.service, {
        kind: 'clip_fetch_indeterminate',
        dedupeKey: rows.runId,
        message: `Instagram clip lookup ended in an unknown state (${rows.status}) — it may have been charged.`,
        context: { runId: rows.runId, postUrl, status: rows.status, workspaceId: sink.workspaceId },
      })
    }
    return {
      ok: false,
      reason: 'The clip lookup did not finish in time and its outcome is unknown — it has been flagged for review.',
      runId: rows.runId,
      costUsd: rows.costUsd,
      indeterminate: true,
    }
  }
  if (rows.status !== 'SUCCEEDED') {
    return { ok: false, reason: `Instagram clip lookup ${rows.status.toLowerCase()}`, runId: rows.runId, costUsd: rows.costUsd }
  }

  const clip = rows.items.map(parseReelItem).find((item): item is InstagramReelCandidate => item !== null)
  // ENG-1032 (staging, 6 Oct) — the actor answers a geo-blocked post with `error: 'restricted_page'`.
  // Said as what it is, so the card does not blame the post for being private.
  if (!clip && rows.items.some((item) => (item as { error?: unknown }).error === 'restricted_page')) {
    return {
      ok: false,
      reason: 'That post is restricted in some countries, so it could not be downloaded.',
      runId: rows.runId,
      costUsd: rows.costUsd,
    }
  }
  if (!clip) {
    return {
      ok: false,
      reason: 'That post has no downloadable video — it may be a photo, or private.',
      runId: rows.runId,
      costUsd: rows.costUsd,
    }
  }
  if (clip.durationSeconds != null && clip.durationSeconds > CLIP_MAX_SOURCE_SECONDS) {
    return {
      ok: false,
      reason: `That clip is ${Math.round(clip.durationSeconds)}s long — too long to use.`,
      runId: rows.runId,
      costUsd: rows.costUsd,
    }
  }
  return { ok: true, clip, runId: rows.runId, costUsd: rows.costUsd }
}

/**
 * The morning run's footage candidates for one cleared account. Returns [] rather than throwing:
 * one dead account must not take the other accounts' candidates with it.
 */
export async function listRecentReelsForAccount(
  input: { handle: string; limit: number },
  sink?: CostSink,
): Promise<InstagramReelCandidate[]> {
  const handle = normaliseHandle(input.handle)
  if (!handle || !isApifyConfigured()) return []
  const limit = Math.max(1, Math.min(Math.round(input.limit), 20))

  try {
    const rows = await runReelActor([handle], limit)
    await recordApifyCost(sink, rows, 'instagram_reel_list')
    return rows.items
      .map(parseReelItem)
      .filter((item): item is InstagramReelCandidate => item !== null)
      .filter((item) => !item.durationSeconds || item.durationSeconds <= CLIP_MAX_SOURCE_SECONDS)
      .slice(0, limit)
  } catch (error) {
    console.warn(
      `[clip-reel] reel listing failed for @${handle}:`,
      error instanceof Error ? error.message : error,
    )
    return []
  }
}

/** Footage the client supplied on the morning card — a paste or an upload the caller stored. */
export interface SuppliedFootage {
  clipUrl: string
  ownerHandle: string
  /** The human who supplied it; their action IS the licence decision, and it is recorded as such. */
  suppliedByLabel: string
  sourcePostUrl?: string
  durationSeconds?: number
}

export interface ResolveFootageInput {
  /** REQUIRED. A missing or empty list clears nothing — see the module docblock. */
  clearedAccounts: ClearedFootageInput
  postUrl?: string
  /** The paste/upload branch. A human's supply is their own licence decision. */
  supplied?: SuppliedFootage
  /** An already-resolved clip (from the morning run's candidate listing) — skips a second run. */
  resolved?: InstagramReelCandidate
  sink?: CostSink
}

/**
 * The ONE gate. Every path that reaches the compositor comes through here.
 *
 * Refusal is ordered by what it costs to learn:
 *   1. a supplied clip — the human decided; record it and look the handle up for the note;
 *   2. an already-resolved candidate — clearance re-checked, no new actor run;
 *   3. a permalink that NAMES its owner (`/<handle>/reel/<code>`) — refused for free, no run;
 *   4. a `/p/<code>/` permalink — one run to learn the owner, then refused before any download.
 */
export async function resolveFootageForPick(input: ResolveFootageInput): Promise<ResolvedFootage> {
  const { clearedAccounts } = input

  if (input.supplied) {
    const owner = normaliseHandle(input.supplied.ownerHandle)
    if (!owner) return { status: 'none', reason: 'The supplied clip has no owner handle.' }
    return {
      status: 'supplied',
      source_post_url: input.supplied.sourcePostUrl ?? undefined,
      source_account: owner,
      credit_line: creditLineFor(owner),
      // The human's own record of the licence, plus the workspace's note when the account is
      // ALSO on the cleared list — both, because they are different claims.
      licence_note: [
        `supplied by ${input.supplied.suppliedByLabel}`,
        clearanceNoteFor(clearedAccounts, owner),
      ].filter(Boolean).join(' · '),
      clip: {
        videoUrl: input.supplied.clipUrl,
        ownerHandle: owner,
        durationSeconds: input.supplied.durationSeconds,
      },
    }
  }

  const candidate = input.resolved
  if (candidate) {
    if (!isClearedFootageAccount(clearedAccounts, candidate.ownerHandle)) {
      return unlicensed(candidate.postUrl, candidate.ownerHandle)
    }
    return fetched(clearedAccounts, candidate)
  }

  if (!input.postUrl?.trim()) {
    return { status: 'none', reason: 'No clip was proposed for this piece.' }
  }

  // Free refusal first: a `/<handle>/reel/<code>/` permalink names its owner, so an uncleared
  // account is settled here with no actor run and no charge.
  const handleInUrl = instagramHandleFromUrl(input.postUrl)
  if (handleInUrl && !isClearedFootageAccount(clearedAccounts, handleInUrl)) {
    return unlicensed(input.postUrl, handleInUrl)
  }

  const result = await fetchInstagramPostClip({ postUrl: input.postUrl }, input.sink)
  if (!result.ok) {
    return {
      status: 'none',
      source_post_url: input.postUrl,
      reason: result.reason,
      ...(result.indeterminate ? { indeterminate: true } : {}),
    }
  }
  if (!isClearedFootageAccount(clearedAccounts, result.clip.ownerHandle)) {
    return unlicensed(input.postUrl, result.clip.ownerHandle)
  }
  return fetched(clearedAccounts, result.clip)
}

function unlicensed(postUrl: string, owner: string): ResolvedFootage {
  return {
    status: 'unlicensed',
    source_post_url: postUrl,
    source_account: owner,
    reason: `@${owner} is not on this workspace's cleared footage list.`,
  }
}

function fetched(clearedAccounts: ClearedFootageInput, clip: InstagramReelCandidate): ResolvedFootage {
  return {
    status: 'fetched',
    source_post_url: clip.postUrl,
    source_account: clip.ownerHandle,
    credit_line: creditLineFor(clip.ownerHandle),
    licence_note: clearanceNoteFor(clearedAccounts, clip.ownerHandle),
    clip,
  }
}

export type DownloadClipResult =
  | { ok: true; path: string; bytes: number }
  | { ok: false; reason: string }

/**
 * Download a clip to disk with the 80 MB cap and the CDN allowlist.
 *
 * A thin, named wrapper over the shared {@link downloadBoundedVideo} so both the provider path and
 * the supplied path get the SAME content-type gate, the same streaming byte cap, and the same
 * redirect refusal — before ENG-535's review they were two functions and only one had all three.
 */
export async function downloadInstagramClip(
  videoUrl: string,
  destPath: string,
  options?: { maxBytes?: number; extraHostSuffixes?: readonly string[] },
): Promise<DownloadClipResult> {
  const result = await downloadBoundedVideo(videoUrl, {
    destPath,
    maxBytes: options?.maxBytes ?? CLIP_MAX_BYTES,
    allowHostSuffixes: [...INSTAGRAM_MEDIA_HOST_SUFFIXES, ...(options?.extraHostSuffixes ?? [])],
    connectTimeIpCheck: true,
  })
  return result.ok ? { ok: true, path: result.path, bytes: result.bytes } : { ok: false, reason: result.reason }
}
