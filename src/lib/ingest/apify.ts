import { ApifyClient } from 'apify-client'

/**
 * Instagram and YouTube ingestion, via Apify.
 *
 * ─── `.start()`, never `.call()` ───
 *
 * `.call()` polls client-side until the actor finishes. Actor default timeouts are **seven
 * days**, and this runs on Vercel, where the ceiling is 300 seconds. `.call()` is a function
 * that cannot succeed here; it can only time out and leave a paid actor run orphaned. So:
 * `.start()`, a webhook, and a reconciler for the webhooks that never arrive.
 *
 * ─── The cost cap that is not the one you reach for ───
 *
 * `maxItems` is a **silent no-op on PAY_PER_EVENT actors** — you set it, it is accepted, and
 * it caps nothing. The cap that works is **`maxTotalChargeUsd`**, and a missing cost cap is
 * invisible until the invoice. Every actor call in this file carries one, and a test asserts
 * it, because there is no other way to notice its absence.
 *
 * ─── Failure is per-source ───
 *
 * Instagram actors break when Meta ships changes (99.5% success over 7.6M runs; YouTube
 * 97.8%). One source failing must not take the others' results with it.
 */

/** The env var. `APIFY_TOKEN` is what the plan names; `APIFY_API_KEY` is what this repo already has. */
/** True when a token is configured — for callers that fail OPEN without one instead of throwing. */
export function hasApifyToken(): boolean {
  return Boolean(process.env.APIFY_TOKEN?.trim() || process.env.APIFY_API_KEY?.trim())
}

function apifyToken(): string {
  const token = process.env.APIFY_TOKEN?.trim() || process.env.APIFY_API_KEY?.trim()
  if (!token) {
    throw new Error('APIFY_TOKEN (or APIFY_API_KEY) is not set — brand-kit ingestion is unavailable.')
  }
  return token
}

export function isApifyConfigured(): boolean {
  return Boolean(process.env.APIFY_TOKEN?.trim() || process.env.APIFY_API_KEY?.trim())
}

/** Server-only. NEVER `NEXT_PUBLIC_` — this token can spend money. */
export function apifyClient(): ApifyClient {
  return new ApifyClient({ token: apifyToken() })
}

export const ACTORS = {
  instagram: 'apify/instagram-scraper',
  youtube: 'streamers/youtube-scraper',
} as const

export type IngestSourceType = 'instagram' | 'youtube'

/**
 * A hard ceiling per ingest, in USD.
 *
 * Small on purpose. An operator pastes a handle; they are not authorising an unbounded scrape,
 * and a brand kit needs a profile and a few dozen posts, not a corpus.
 */
export const MAX_CHARGE_USD = 0.5

/** Actor-run timeout, in seconds. OURS — not the actor's seven-day default. */
export const RUN_TIMEOUT_SECS = 300

export interface StartIngestInput {
  sourceType: IngestSourceType
  /** An Instagram handle (with or without `@`), or a YouTube channel/video URL. */
  sourceRef: string
  /** Where Apify should call us back. Carries no secret — the secret rides a header. */
  webhookUrl: string
  /** Apify's `headersTemplate` puts the shared secret in a header, not the URL. */
  webhookSecret: string
}

export interface StartedRun {
  externalRunId: string
  actorId: string
}

function canReceiveApifyWebhook(webhookUrl: string): boolean {
  const hostname = new URL(webhookUrl).hostname.toLowerCase()
  return hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1'
}

/**
 * First-path segments Instagram owns. A URL whose first segment is one of these names a POST, not
 * an account, so nothing may read a handle out of it.
 *
 * `share` and `s` are the shape Instagram's own "Copy link" button produces
 * (`instagram.com/share/reel/<code>`), and `tv` is the legacy IGTV permalink. Before ENG-535 they
 * were absent, and a second reserved list in the clip fetcher read "share" as the OWNER of a shared
 * reel — which meant a share link was refused as an uncleared account literally called `share`.
 * ONE list, exported, so a third copy is never written.
 */
export const INSTAGRAM_RESERVED_PATHS: ReadonlySet<string> = new Set([
  'accounts',
  'explore',
  'p',
  'reel',
  'reels',
  's',
  'share',
  'stories',
  'tv',
])

/**
 * The account handle an Instagram URL names, or null when it names none.
 *
 * NON-throwing, which is the difference from {@link normalizeInstagramUsername}: callers that ask
 * "whose account is this, if any?" (a licence check on a permalink) get an answer they can act on,
 * while callers that demand a profile reference keep the throwing validator built on top of it.
 */
export function instagramUsernameFromUrl(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url.includes('://') ? url : `https://${url}`)
  } catch {
    return null
  }
  if (!/^(?:www\.)?instagram\.com$/i.test(parsed.hostname.replace(/\.$/, ''))) return null
  const first = parsed.pathname.split('/').filter(Boolean)[0]
  if (!first) return null
  let candidate: string
  try {
    candidate = decodeURIComponent(first)
  } catch {
    return null
  }
  if (INSTAGRAM_RESERVED_PATHS.has(candidate.toLowerCase())) return null
  return /^[A-Za-z0-9._]{1,30}$/.test(candidate) ? candidate.toLowerCase() : null
}

/**
 * Convert any supported Instagram profile reference into a canonical profile URL for Apify.
 *
 * Instagram commonly appends locale/tracking parameters (for example `?hl=en`) to copied
 * profile URLs. Passing that suffix through can make an actor return the wrong page shape. Brand
 * source ingestion also must not silently accept post/reel URLs: one source is one profile feed.
 */
export function normalizeInstagramUsername(sourceRef: string): string {
  const trimmed = sourceRef.trim()
  if (!trimmed) throw new Error('Enter an Instagram handle or profile URL.')

  let candidate = trimmed.replace(/^@/, '')
  const looksLikeInstagramUrl = /^(?:https?:\/\/)?(?:www\.)?instagram\.com(?:\/|$)/i.test(candidate)

  if (looksLikeInstagramUrl) {
    const handle = instagramUsernameFromUrl(candidate)
    if (!handle) {
      throw new Error('Use an Instagram profile URL or @handle, not a post, reel, or story URL.')
    }
    candidate = handle
  } else {
    // Be forgiving of a copied plain handle with a trailing slash/query, but reject arbitrary
    // URLs below through the username character allow-list.
    candidate = candidate.split(/[/?#]/, 1)[0]
  }

  if (!/^[A-Za-z0-9._]{1,30}$/.test(candidate)) {
    throw new Error('Enter a valid Instagram @handle or instagram.com profile URL.')
  }

  return candidate
}

export function normalizeInstagramProfileUrl(sourceRef: string): string {
  return `https://www.instagram.com/${normalizeInstagramUsername(sourceRef)}/`
}

/**
 * Kick off an actor run and return immediately.
 *
 * The webhook secret goes in a HEADER, via Apify's `headersTemplate`. A URL-borne secret is
 * written verbatim into Vercel's request logs, into any proxy in front of them, and into error
 * breadcrumbs — it is a secret that leaks by design.
 */
export async function startIngest(input: StartIngestInput): Promise<StartedRun> {
  const client = apifyClient()
  const actorId = ACTORS[input.sourceType]
  const webhookOptions = canReceiveApifyWebhook(input.webhookUrl)
    ? {
        webhooks: [
          {
            eventTypes: ['ACTOR.RUN.SUCCEEDED', 'ACTOR.RUN.FAILED', 'ACTOR.RUN.TIMED_OUT', 'ACTOR.RUN.ABORTED'] as const,
            requestUrl: input.webhookUrl,
            headersTemplate: JSON.stringify({ 'x-apify-secret': input.webhookSecret }),
          },
        ],
      }
    : {}

  const run = await client.actor(actorId).start(buildActorInput(input), {
    // OUR timeout, not the actor's seven-day default.
    timeout: RUN_TIMEOUT_SECS,
    // THE cost cap. `maxItems` does nothing on PAY_PER_EVENT actors.
    maxTotalChargeUsd: MAX_CHARGE_USD,
    ...webhookOptions,
  })

  return { externalRunId: run.id, actorId }
}

/** The per-actor input shape. Kept together so the two actors' quirks live in one place. */
function buildActorInput(input: StartIngestInput): Record<string, unknown> {
  if (input.sourceType === 'instagram') {
    return {
      directUrls: [normalizeInstagramProfileUrl(input.sourceRef)],
      resultsType: 'posts',
      resultsLimit: 30,
      addParentData: false,
    }
  }

  return {
    startUrls: [{ url: input.sourceRef.trim() }],
    maxResults: 20,
    // The transcript is where a YouTube channel's voice actually lives.
    downloadSubtitles: true,
  }
}

export interface FetchedRun {
  status: string
  /** The dataset id, read from APIFY — never from a webhook payload. */
  defaultDatasetId: string | null
  usageTotalUsd: number | null
  /**
   * ENG-843 — when the run reached its terminal status, ISO, or null while it is still going. The
   * cost reconciler reads it: pay-per-event charges keep landing for a few seconds after this.
   */
  finishedAt?: string | null
}

/**
 * Look up a run by id, and read its dataset id from Apify itself.
 *
 * This is load-bearing. A webhook payload CLAIMS a dataset id, and believing it means a forged
 * webhook can point us at an attacker's dataset — which becomes a brand kit, which becomes an
 * Editorial Guideline, which is loaded into the agent's system prompt as ground truth. We
 * accept only the run id from the payload, find OUR row for it, and then ask Apify what that
 * run's dataset actually is.
 */
export async function fetchRun(externalRunId: string): Promise<FetchedRun | null> {
  const run = await apifyClient().run(externalRunId).get()
  if (!run) return null

  return {
    status: run.status,
    defaultDatasetId: run.defaultDatasetId ?? null,
    // ENG-790 — the same reading the bounded runner uses: a pay-per-event total of 0 at settle is
    // summed from the charged events rather than recorded as free.
    usageTotalUsd: runCostUsd(run),
    finishedAt: isoOrNull(run.finishedAt),
  }
}

function isoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null
  const at = new Date(value)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

/** The rows an actor produced. Untyped by the client — zod-parsed by the caller. */
export async function fetchDatasetItems(datasetId: string): Promise<unknown[]> {
  const { items } = await apifyClient().dataset(datasetId).listItems()
  return items
}

/** A run's log (a free read; null when it cannot be had). */
export async function fetchRunLog(runId: string): Promise<string | null> {
  return (await apifyClient().log(runId).get().catch(() => null)) ?? null
}

/**
 * Cost cap for ONE single-item actor run (resolve a post's media, fetch one reel).
 *
 * An order of magnitude under {@link MAX_CHARGE_USD}, which budgets a whole profile sweep. Measured
 * price of the runs this bounds (2026-09-05, FREE tier): $0.0033 for one Instagram reel. `maxItems`
 * is a silent no-op on a PAY_PER_EVENT actor — this is the cap that binds.
 */
export const SINGLE_POST_MAX_CHARGE_USD = 0.05

export interface BoundedRunResult {
  status: string
  datasetId: string | null
  /**
   * What Apify says the run actually cost. Recorded, never assumed from a constant. See
   * {@link runCostUsd}: for a pay-per-event actor the run's own total is still 0 the moment it
   * settles, so this is summed from the charged events instead.
   */
  costUsd: number | null
  runId: string
  /**
   * True when the deadline passed and the run's outcome could NOT be established — it may have
   * succeeded and billed, or still be running. AGENTS.md: an unknown external effect is observed or
   * escalated, never reported as a failure. The caller escalates; it does not retry.
   */
  indeterminate?: boolean
}

/**
 * Apify statuses that are still in flight. `TIMING-OUT` and `ABORTING` are transitional — a poll
 * that treats them as terminal stops waiting on a run that is about to report a real outcome, and
 * then reads a null dataset id as a failure.
 */
const NON_TERMINAL_RUN_STATUSES = new Set(['READY', 'RUNNING', 'TIMING-OUT', 'ABORTING'])

/** The slice of an Apify run record {@link runCostUsd} reads. Every field is optional on the wire. */
export interface RunCostRecord {
  usageTotalUsd?: number | null
  chargedEventCounts?: Record<string, number> | null
  pricingInfo?: {
    pricingModel?: string
    pricingPerEvent?: { actorChargeEvents?: Record<string, { eventPriceUsd?: number }> }
  } | null
}

/** The two prices a run record carries, each `null` when absent. */
function runPrices(run: RunCostRecord | null | undefined): { total: number | null; events: number | null; eventsLanded: boolean } {
  if (!run) return { total: null, events: null, eventsLanded: false }
  const total = typeof run.usageTotalUsd === 'number' && Number.isFinite(run.usageTotalUsd) ? run.usageTotalUsd : null
  const prices = run.pricingInfo?.pricingPerEvent?.actorChargeEvents
  const counts = run.chargedEventCounts
  if (!prices || !counts) return { total, events: null, eventsLanded: false }
  let events = 0
  let eventsLanded = false
  for (const [event, count] of Object.entries(counts)) {
    const price = prices[event]?.eventPriceUsd
    if (typeof price !== 'number' || typeof count !== 'number' || !Number.isFinite(price) || !Number.isFinite(count)) continue
    if (count > 0) eventsLanded = true
    events += price * count
  }
  return { total, events, eventsLanded }
}

/**
 * ENG-790 — what a run cost, from the record as it stands: the run's own total when it is at least
 * what the charged events imply, else the events sum, else the total. Both can be behind the truth
 * on a freshly settled pay-per-event run (see {@link settledCostUsd}); this is the best reading of
 * ONE record, and the higher of the two is the less wrong one.
 */
export function runCostUsd(run: RunCostRecord | null | undefined): number | null {
  const { total, events } = runPrices(run)
  if (total === null) return events
  if (events === null) return total
  return Math.max(total, events)
}

/**
 * ENG-790 — the re-read schedule for a settled pay-per-event run whose cost has not landed.
 *
 * `usageTotalUsd` was recorded the moment the run reached a terminal status, and for a pay-per-event
 * actor that is NOT when the charge is known. MEASURED 2026-09-22:
 * - `apify/facebook-posts-scraper` (run `ppxyfhHwwyqPo4bUF`): at settle every charged-event count is
 *   present and ZERO and the total is 0; the counts land ~2 s after settle, the total ~4 s after.
 * - The events land ONE AT A TIME: a caption lookup (`EmXiEPHHOh6007qjG`) re-read at 1.5 s saw the
 *   start fee alone and recorded $0.001 for a $0.005 run.
 * - The total can be ABOVE ZERO and still partial: a Facebook video run (`tvHbhEKA3FSm1dkw7`)
 *   settled with $0.000051 of platform usage and its $0.09 start fee not yet on the record, while an
 *   identical run four minutes earlier (`TjmEBQvGQKk2jyYEz`) had the fee at settle.
 * So a read is accepted only once at least one charged event has landed AND the run's total is at
 * least the events sum (the total then includes them). Otherwise re-read once a second, up to
 * {@link COST_SETTLE_RECHECKS} times, and record the higher of the two readings when the polls run
 * out. A flat-price or free actor is never polled.
 */
export const COST_SETTLE_RECHECK_MS = 1_000
export const COST_SETTLE_RECHECKS = 6

function landedTotal(run: RunCostRecord): number | null {
  const { total, events, eventsLanded } = runPrices(run)
  return eventsLanded && total !== null && events !== null && total >= events ? total : null
}

async function settledCostUsd(
  run: RunCostRecord,
  reread: () => Promise<RunCostRecord | null | undefined>,
): Promise<number | null> {
  if (run.pricingInfo?.pricingModel !== 'PAY_PER_EVENT') return runCostUsd(run)
  let latest: RunCostRecord = run
  for (let attempt = 0; ; attempt++) {
    const landed = landedTotal(latest)
    if (landed !== null) return landed
    if (attempt >= COST_SETTLE_RECHECKS) return runCostUsd(latest)
    await new Promise((resolve) => setTimeout(resolve, COST_SETTLE_RECHECK_MS))
    latest = (await reread().catch(() => undefined)) ?? latest
  }
}

const MAX_CONSECUTIVE_POLL_FAILURES = 2
const POLL_FAILURE_BACKOFF_MS = 1_000
const SETTLE_READ_ATTEMPTS = 3

/**
 * Start an actor and wait for it with a HARD deadline, aborting the run if the deadline passes.
 *
 * This is the bounded middle ground between this module's two existing postures. `.start()` plus a
 * webhook (see the header) is right for an ingest that may run for minutes and whose result nobody
 * is waiting on. `.call()` is wrong on its own because it polls against the actor's SEVEN-DAY
 * default. But a single-item lookup — one post's image for a chat turn, one reel for a compositor —
 * has to answer INSIDE the request, and the objection was always to the unbounded wait, not to
 * waiting.
 *
 * So: our own actor-run `timeout`, our own poll deadline, our own cost cap, and — the part `.call()`
 * cannot do — `abort()` on the run when the deadline passes, so a slow run is stopped rather than
 * left to bill on after nobody is listening.
 */
export async function runActorBounded(
  actorId: string,
  input: Record<string, unknown>,
  options: {
    timeoutSecs: number
    waitMs: number
    maxChargeUsd?: number
    /**
     * ENG-791 — the run's memory, in MB. Absent, the actor's own default applies. A pay-per-event
     * actor's START fee is charged per GB of memory (one event per GB, minimum one), so a
     * metadata lookup left at a 2 GB default pays that fee twice.
     */
    memoryMbytes?: number
    /** ENG-1282 — pin the actor's build (a small community actor changes under us otherwise). */
    build?: string
  },
): Promise<BoundedRunResult> {
  const client = apifyClient()
  const started = await client.actor(actorId).start(input, {
    timeout: options.timeoutSecs,
    maxTotalChargeUsd: options.maxChargeUsd ?? SINGLE_POST_MAX_CHARGE_USD,
    ...(options.memoryMbytes ? { memory: options.memoryMbytes } : {}),
    ...(options.build ? { build: options.build } : {}),
  })

  const runClient = client.run(started.id)

  const abortAndSettle = async (): Promise<BoundedRunResult> => {
    await runClient.abort().catch(() => undefined)
    // The abort is a REQUEST, not an outcome. Re-read the run: between the last poll and the
    // abort landing it may have SUCCEEDED — and been charged — and reporting that as a failure
    // would lose both a usable result and a real ledger row. Anything still unsettled is
    // returned as INDETERMINATE for the caller to escalate.
    // ENG-1041 — the poll may have failed because Apify's API is down, and then a single re-read
    // fails for the same reason and the run is returned with no cost at all. Re-read a few times.
    let settled: Awaited<ReturnType<typeof runClient.get>> | null = null
    for (let attempt = 0; attempt < SETTLE_READ_ATTEMPTS && !settled; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, POLL_FAILURE_BACKOFF_MS))
      settled = await runClient.get().catch(() => null) ?? null
    }
    if (settled && !NON_TERMINAL_RUN_STATUSES.has(settled.status)) {
      return {
        status: settled.status,
        datasetId: settled.defaultDatasetId ?? null,
        costUsd: await settledCostUsd(settled, () => runClient.get()),
        runId: started.id,
        indeterminate: settled.status !== 'SUCCEEDED',
      }
    }
    return {
      status: settled?.status ?? 'UNKNOWN',
      datasetId: settled?.defaultDatasetId ?? null,
      costUsd: runCostUsd(settled),
      runId: started.id,
      indeterminate: true,
    }
  }

  const deadline = Date.now() + options.waitMs
  let run = started
  let pollFailures = 0
  while (NON_TERMINAL_RUN_STATUSES.has(run.status)) {
    const remainingSecs = Math.floor((deadline - Date.now()) / 1000)
    if (remainingSecs <= 0) return abortAndSettle()
    // `waitForFinish` caps each API-side wait at 60s internally; this loop owns the real deadline.
    try {
      run = await runClient.waitForFinish({ waitSecs: Math.min(remainingSecs, 30) })
      pollFailures = 0
    } catch (error) {
      // ENG-1041 (ENG-575 item 2) — a poll that THROWS (an Apify 5xx, a dropped socket) used to
      // escape this function, so the caller's catch skipped both the abort and its cost row: a
      // started run billed on with nothing in `workspace_cost_ledger`. One transient failure is
      // retried; a second in a row stops the run and returns what it cost, like the deadline does.
      pollFailures += 1
      if (pollFailures >= MAX_CONSECUTIVE_POLL_FAILURES) {
        console.warn(
          `[apify] run ${started.id} poll failed ${pollFailures}x; aborting:`,
          error instanceof Error ? error.message : error,
        )
        return abortAndSettle()
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_FAILURE_BACKOFF_MS))
    }
  }

  return {
    status: run.status,
    datasetId: run.defaultDatasetId ?? null,
    costUsd: await settledCostUsd(run, () => runClient.get()),
    runId: started.id,
  }
}
