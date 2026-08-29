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

const INSTAGRAM_RESERVED_PATHS = new Set([
  'accounts',
  'explore',
  'p',
  'reel',
  'reels',
  'stories',
])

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
    const url = new URL(candidate.includes('://') ? candidate : `https://${candidate}`)
    const path = url.pathname.split('/').filter(Boolean)
    candidate = decodeURIComponent(path[0] ?? '')
    if (!candidate || INSTAGRAM_RESERVED_PATHS.has(candidate.toLowerCase())) {
      throw new Error('Use an Instagram profile URL or @handle, not a post, reel, or story URL.')
    }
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
    usageTotalUsd: run.usageTotalUsd ?? null,
  }
}

/** The rows an actor produced. Untyped by the client — zod-parsed by the caller. */
export async function fetchDatasetItems(datasetId: string): Promise<unknown[]> {
  const { items } = await apifyClient().dataset(datasetId).listItems()
  return items
}
