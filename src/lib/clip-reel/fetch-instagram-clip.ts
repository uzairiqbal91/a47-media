/**
 * ENG-535 U4v — fetch the licensed Instagram clip a "70/30" reel is built on.
 *
 * ─── Which actor, and why ───
 *
 * `apify/instagram-reel-scraper` (`xMc5Ga1oCONPmWJIa`), NOT the `apify/instagram-scraper` this repo
 * already calls for brand-kit ingestion. Verified against the live Apify API on 2026-09-05, not
 * guessed: its input takes an array of usernames OR post/reel URLs in one field (`username`), and
 * its dataset rows carry `videoUrl` — the field the compositor needs, and the one the profile
 * scraper's `resultsType:'posts'` shape does not reliably fill for a reel. Both recorded responses
 * are committed under `__tests__/fixtures/`, so the parser is tested against real bytes.
 *
 * Measured cost (2026-09-05, FREE tier, the price this account actually paid):
 *   - one reel by URL      → $0.0033   (one `actor-start` @ $0.001 + one `reel` @ ~$0.0023)
 *   - three reels by handle → $0.0056
 * Budget one clip fetch per reel-format pick, so a 3-piece day that makes one reel costs well
 * under a cent. `maxTotalChargeUsd` is the only cap that binds on a PAY_PER_EVENT actor
 * (`maxItems` is a silent no-op — see `src/lib/ingest/apify.ts`), so every call here carries one.
 *
 * ─── Why this waits, when `src/lib/ingest/apify.ts` refuses to ───
 *
 * That module's rule is `.start()`, never `.call()`, because `.call()` polls against the actor's
 * SEVEN-DAY default timeout and cannot succeed inside a Vercel function. The rule is about
 * unbounded waiting, not about waiting. Here the wait is bounded three ways — our own actor-run
 * `timeout`, our own poll deadline, and an `abort()` on the run when the deadline passes so no paid
 * actor run is left orphaned — and the caller genuinely needs the answer inline (a reel either has
 * footage now or is made as a carousel instead). A single reel finished in ~16s when measured.
 *
 * ─── The licensing gate is the CALLER's, and the owner is not who you asked for ───
 *
 * `fetchInstagramPostClip` deliberately does NOT enforce clearance: it is also how an operator's
 * pasted URL is inspected, and refusing before we know the owner would mean never learning it.
 * {@link resolveFootageForPick} is the gated entry point, and it checks the owner handle the actor
 * REPORTS. That distinction is load-bearing and was measured: asking for @nasa's recent reels
 * returned rows owned by `jeopardy`, `astro_anil` and `nasajohnson` — Instagram collabs and
 * reposts surface under the queried account, so clearing an account does not clear everything that
 * appears on it.
 */
import type { ApifyClient } from 'apify-client'
import { apifyClient, isApifyConfigured } from '@/lib/ingest/apify'
import { safeFetch } from '@/lib/net/safe-fetch'

/** The verified actor. Pinned by id-less slug (Apify resolves `user~name`), same style as `ACTORS`. */
export const INSTAGRAM_REEL_ACTOR = 'apify/instagram-reel-scraper'

/** Hard cost ceiling for ONE clip lookup. ~15x the measured single-reel price: enough headroom for
 *  a tier change or a retry inside the actor, small enough that a runaway loop is visible. */
export const CLIP_MAX_CHARGE_USD = 0.05

/** OUR actor-run timeout, in seconds — never the actor's 20,000s default. */
export const CLIP_RUN_TIMEOUT_SECS = 90

/** How long we poll for the run before aborting it and giving up. Leaves room inside a 300s
 *  Vercel function for the download + compose that follow. */
export const CLIP_WAIT_TIMEOUT_MS = 100_000

/** Reject a clip whose bytes exceed this. 80 MB is the spec cap; the bucket's own limit is higher. */
export const CLIP_MAX_BYTES = 80 * 1024 * 1024

/** A 70/30 reel is 10–30s of clip (playbook §2.6). Longer source is fine — we trim — but a wildly
 *  long clip is a sign the wrong post was resolved, and downloading it is wasted bytes. */
export const CLIP_MAX_SOURCE_SECONDS = 15 * 60

export interface InstagramClip {
  videoUrl: string
  thumbnailUrl?: string
  /** The handle the ACTOR reports as the owner — not the account that was queried. */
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
  | { ok: true; clip: InstagramClip }
  | { ok: false; reason: string }

/** One entry of `editorial_routines.cleared_footage_accounts`. Plain strings are accepted too, so a
 *  caller holding a bare handle list does not have to reshape it. */
export interface ClearedFootageAccount {
  platform?: string
  handle?: string
  permission_note?: string
  added_by?: string
  added_at?: string
}

export type ClearedFootageInput = ReadonlyArray<ClearedFootageAccount | string> | null | undefined

/** Footage status as `daily_plan_items.material.footage.status` spells it. */
export type FootageStatus = 'none' | 'candidate' | 'fetched' | 'supplied' | 'unlicensed'

export interface ResolvedFootage {
  status: FootageStatus
  source_post_url?: string
  source_account?: string
  credit_line?: string
  licence_note?: string
  clip?: InstagramClip
  /** Plain-language reason the card can show the client when nothing usable came back. */
  reason?: string
}

/* ────────────────────────────── pure helpers ────────────────────────────── */

/** Lowercase, `@`-stripped, whitespace-trimmed. One spelling for every handle comparison here. */
export function normaliseHandle(handle: string | null | undefined): string {
  return (handle ?? '').trim().replace(/^@+/, '').toLowerCase()
}

/**
 * Is `ownerHandle` on the workspace's cleared list? Case-insensitive, `@`-insensitive, and it
 * compares against the OWNER the actor reported (see the module docblock). An empty or absent
 * list clears nothing — the default is refuse, not allow.
 */
export function isClearedFootageAccount(
  clearedAccounts: ClearedFootageInput,
  ownerHandle: string | null | undefined,
): boolean {
  const owner = normaliseHandle(ownerHandle)
  if (!owner) return false
  if (!clearedAccounts?.length) return false
  return clearedAccounts.some((entry) => {
    if (typeof entry === 'string') return normaliseHandle(entry) === owner
    if (entry.platform && entry.platform.toLowerCase() !== 'instagram') return false
    return normaliseHandle(entry.handle) === owner
  })
}

/** The permission note recorded for a cleared owner, when the list carries one. */
export function clearanceNoteFor(
  clearedAccounts: ClearedFootageInput,
  ownerHandle: string | null | undefined,
): string | undefined {
  const owner = normaliseHandle(ownerHandle)
  if (!owner || !clearedAccounts?.length) return undefined
  for (const entry of clearedAccounts) {
    if (typeof entry === 'string') continue
    if (normaliseHandle(entry.handle) === owner && entry.permission_note) return entry.permission_note
  }
  return undefined
}

/** The on-screen credit the playbook's T8 spec requires ("Video: @handle", small sans, lower frame). */
export function creditLineFor(ownerHandle: string | null | undefined): string {
  const handle = normaliseHandle(ownerHandle)
  return handle ? `Video: @${handle}` : 'Video: source'
}

/** Path segments that are Instagram's own, never a handle. */
const INSTAGRAM_RESERVED_SEGMENTS = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts'])

/**
 * The owner handle carried IN a permalink, when it carries one.
 *
 * Instagram has two permalink shapes and only one of them names the account:
 * `instagram.com/<handle>/reel/<code>/` does, `instagram.com/p/<code>/` does not. When the handle is
 * there, clearance can be decided for free — no actor run, no charge. When it is not, the owner is
 * simply unknowable until something asks Instagram, which is the case `resolveFootageForPick` pays
 * for. Returns null rather than guessing.
 */
export function instagramHandleFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (!/(^|\.)instagram\.com$/i.test(parsed.hostname)) return null
    const first = parsed.pathname.split('/').filter(Boolean)[0]
    if (!first) return null
    const handle = decodeURIComponent(first).toLowerCase()
    if (INSTAGRAM_RESERVED_SEGMENTS.has(handle)) return null
    return /^[a-z0-9._]{1,30}$/.test(handle) ? handle : null
  } catch {
    return null
  }
}

/**
 * Instagram/Facebook media CDNs, and nothing else. The clip URL comes from a third party, so the
 * download must not follow it to an arbitrary host even after `safeFetch`'s SSRF checks pass —
 * those stop private addresses, not a public host we have no business fetching from.
 *
 * The suffixes are the ones actually observed in the recorded fixtures
 * (`instagram.fvgo3-2.fna.fbcdn.net`, `scontent-muc2-1.cdninstagram.com`) plus the apex domains.
 */
const ALLOWED_MEDIA_HOST_SUFFIXES = [
  '.cdninstagram.com',
  '.fbcdn.net',
  '.instagram.com',
  '.facebook.com',
] as const

export function isInstagramMediaHost(url: string): boolean {
  let host: string
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return false
    host = parsed.hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'cdninstagram.com' || host === 'fbcdn.net') return true
  if (host === 'instagram.com' || host === 'facebook.com') return true
  return ALLOWED_MEDIA_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

/**
 * Read one actor row into our shape. TOLERANT on purpose: Apify actor authors add and rename fields
 * between builds, and the only field this whole unit cannot do without is `videoUrl`. Everything
 * else degrades to `undefined` rather than failing the fetch.
 *
 * Field names verified against the committed fixtures, with the alternates the actor's older builds
 * and its sibling actors are documented to emit kept as fallbacks.
 */
export function parseReelItem(row: unknown): InstagramReelCandidate | null {
  if (!row || typeof row !== 'object') return null
  const r = row as Record<string, unknown>
  const str = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = r[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
    return undefined
  }
  const num = (...keys: string[]): number | undefined => {
    for (const key of keys) {
      const value = r[key]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    }
    return undefined
  }

  const videoUrl = str('videoUrl', 'video_url', 'videoUrlHd')
  if (!videoUrl) return null

  const shortCode = str('shortCode', 'shortcode', 'code')
  const postUrl = str('url', 'postUrl', 'inputUrl')
    ?? (shortCode ? `https://www.instagram.com/p/${shortCode}/` : undefined)
  if (!postUrl) return null

  const ownerHandle = normaliseHandle(str('ownerUsername', 'owner_username', 'username'))
  if (!ownerHandle) return null

  return {
    videoUrl,
    postUrl,
    ownerHandle,
    thumbnailUrl: str('displayUrl', 'display_url', 'thumbnailUrl', 'imageUrl'),
    ownerName: str('ownerFullName', 'owner_full_name', 'fullName'),
    caption: str('caption', 'text'),
    postedAt: str('timestamp', 'takenAt', 'taken_at_timestamp'),
    durationSeconds: num('videoDuration', 'duration', 'video_duration'),
    // `originalWidth/Height` is the true media size; `dimensionsWidth/Height` is Instagram's
    // display box and is often 720x1280 for a 1080x1920 source. Prefer the truthful pair.
    width: num('originalWidth', 'dimensionsWidth'),
    height: num('originalHeight', 'dimensionsHeight'),
  }
}

/* ────────────────────────────── Apify plumbing ────────────────────────────── */

interface RunActorResult {
  items: unknown[]
  runId: string
  costUsd: number | null
}

/**
 * Start the actor, wait for it with a hard deadline, abort on timeout, read the dataset id from
 * APIFY (never from the run we were handed), and return the rows.
 */
async function runReelActor(
  usernames: string[],
  resultsLimit: number,
  client: ApifyClient,
): Promise<RunActorResult> {
  const started = await client.actor(INSTAGRAM_REEL_ACTOR).start(
    { username: usernames, resultsLimit, skipPinnedPosts: false },
    { timeout: CLIP_RUN_TIMEOUT_SECS, maxTotalChargeUsd: CLIP_MAX_CHARGE_USD },
  )

  const runClient = client.run(started.id)
  const deadline = Date.now() + CLIP_WAIT_TIMEOUT_MS
  let run = started
  while (run.status === 'RUNNING' || run.status === 'READY') {
    const remainingSecs = Math.floor((deadline - Date.now()) / 1000)
    if (remainingSecs <= 0) {
      // Never leave a paid run polling on after we have stopped listening.
      await runClient.abort().catch(() => undefined)
      throw new Error('Instagram clip lookup timed out')
    }
    // `waitForFinish` caps each API-side wait at 60s internally; our loop owns the real deadline.
    run = await runClient.waitForFinish({ waitSecs: Math.min(remainingSecs, 30) })
  }

  if (run.status !== 'SUCCEEDED') {
    throw new Error(`Instagram clip lookup ${run.status.toLowerCase()}`)
  }
  if (!run.defaultDatasetId) {
    throw new Error('Instagram clip lookup returned no dataset')
  }

  const { items } = await client.dataset(run.defaultDatasetId).listItems()
  return { items, runId: started.id, costUsd: run.usageTotalUsd ?? null }
}

/* ────────────────────────────── public API ────────────────────────────── */

/**
 * Fetch ONE post/reel by permalink. Does NOT enforce clearance — see the module docblock; use
 * {@link resolveFootageForPick} when a licence decision is being made.
 */
export async function fetchInstagramPostClip(input: { postUrl: string }): Promise<FetchClipResult> {
  const postUrl = input.postUrl?.trim()
  if (!postUrl) return { ok: false, reason: 'No post URL was given.' }

  let parsed: URL
  try {
    parsed = new URL(postUrl)
  } catch {
    return { ok: false, reason: 'That is not a valid URL.' }
  }
  if (!/(^|\.)instagram\.com$/i.test(parsed.hostname)) {
    return { ok: false, reason: 'Only Instagram post or reel links can be fetched.' }
  }
  if (!isApifyConfigured()) {
    return { ok: false, reason: 'Clip fetching is not configured (APIFY_TOKEN is unset).' }
  }

  let result: RunActorResult
  try {
    result = await runReelActor([parsed.toString()], 1, apifyClient())
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Instagram clip lookup failed' }
  }

  const clip = result.items.map(parseReelItem).find((item): item is InstagramReelCandidate => item !== null)
  if (!clip) {
    return { ok: false, reason: 'That post has no downloadable video — it may be a photo, or private.' }
  }
  if (clip.durationSeconds && clip.durationSeconds > CLIP_MAX_SOURCE_SECONDS) {
    return { ok: false, reason: `That clip is ${Math.round(clip.durationSeconds)}s long — too long to use.` }
  }
  const { postUrl: _permalink, ...rest } = clip
  return { ok: true, clip: rest }
}

/**
 * The morning run's footage candidates for one cleared account. Returns [] rather than throwing:
 * one dead account must not take the other accounts' candidates with it (the per-source failure
 * rule `src/lib/ingest/apify.ts` states for ingestion applies here for the same reason).
 */
export async function listRecentReelsForAccount(
  input: { handle: string; limit: number },
): Promise<InstagramReelCandidate[]> {
  const handle = normaliseHandle(input.handle)
  if (!handle || !isApifyConfigured()) return []
  const limit = Math.max(1, Math.min(Math.round(input.limit), 20))

  try {
    const { items } = await runReelActor([handle], limit, apifyClient())
    return items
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

/**
 * The GATED entry point: resolve footage for one plan item, refusing an uncleared owner.
 *
 * `unlicensed` is returned WITHOUT downloading a byte — the metadata lookup has to happen first
 * (the owner is not knowable from a permalink), but nothing is fetched from the CDN and no clip is
 * handed back, so an uncleared owner's media never lands in our storage.
 */
export async function resolveFootageForPick(input: {
  clearedAccounts: ClearedFootageInput
  postUrl?: string
}): Promise<ResolvedFootage> {
  if (!input.postUrl?.trim()) {
    return { status: 'none', reason: 'No clip was proposed for this piece.' }
  }

  // Free refusal first: a `/<handle>/reel/<code>/` permalink names its owner, so an uncleared
  // account is settled here with no actor run and no charge. A `/p/<code>/` permalink does not, and
  // the lookup below is the only way to learn who owns it — but even then nothing is DOWNLOADED
  // before the check, so an uncleared owner's media never reaches our storage.
  const handleInUrl = instagramHandleFromUrl(input.postUrl)
  if (handleInUrl && !isClearedFootageAccount(input.clearedAccounts, handleInUrl)) {
    return {
      status: 'unlicensed',
      source_post_url: input.postUrl,
      source_account: handleInUrl,
      reason: `@${handleInUrl} is not on this workspace's cleared footage list.`,
    }
  }

  const fetched = await fetchInstagramPostClip({ postUrl: input.postUrl })
  if (!fetched.ok) {
    return { status: 'none', source_post_url: input.postUrl, reason: fetched.reason }
  }

  const { clip } = fetched
  if (!isClearedFootageAccount(input.clearedAccounts, clip.ownerHandle)) {
    return {
      status: 'unlicensed',
      source_post_url: input.postUrl,
      source_account: clip.ownerHandle,
      reason: `@${clip.ownerHandle} is not on this workspace's cleared footage list.`,
    }
  }

  return {
    status: 'fetched',
    source_post_url: input.postUrl,
    source_account: clip.ownerHandle,
    credit_line: creditLineFor(clip.ownerHandle),
    licence_note: clearanceNoteFor(input.clearedAccounts, clip.ownerHandle),
    clip,
  }
}

export type DownloadClipResult =
  | { ok: true; bytes: Buffer; contentType: string }
  | { ok: false; reason: string }

/**
 * Download the clip's bytes with an 80 MB cap and a host allowlist.
 *
 * The cap is enforced TWICE — on `content-length` before buffering, and on the buffered length
 * after — because a chunked response carries no `content-length` and the header is a claim, not a
 * measurement.
 */
export async function downloadInstagramClip(
  videoUrl: string,
  options?: { maxBytes?: number },
): Promise<DownloadClipResult> {
  if (!isInstagramMediaHost(videoUrl)) {
    return { ok: false, reason: 'That clip is not hosted on an Instagram or Facebook CDN.' }
  }
  const maxBytes = options?.maxBytes ?? CLIP_MAX_BYTES

  let response: Response
  try {
    response = await safeFetch(
      videoUrl,
      { signal: AbortSignal.timeout(90_000) },
      { connectTimeIpCheck: true, onFinalUrl: (final) => {
        // Re-check the host AFTER every redirect hop: the allowlist above only saw the first URL.
        if (!isInstagramMediaHost(final)) throw new Error('Clip redirected off the Instagram CDN')
      } },
    )
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Clip download failed' }
  }

  if (!response.ok) return { ok: false, reason: `Clip download failed (HTTP ${response.status})` }

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.startsWith('video/')) {
    return { ok: false, reason: 'That URL did not return a video.' }
  }
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > maxBytes) {
    return { ok: false, reason: `That clip is ${Math.round(declared / 1e6)} MB — over the ${Math.round(maxBytes / 1e6)} MB limit.` }
  }

  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) {
    return { ok: false, reason: `That clip is ${Math.round(bytes.byteLength / 1e6)} MB — over the ${Math.round(maxBytes / 1e6)} MB limit.` }
  }
  if (bytes.byteLength === 0) return { ok: false, reason: 'The clip download was empty.' }

  return { ok: true, bytes, contentType }
}
