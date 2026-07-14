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
  const token = process.env.APIFY_TOKEN ?? process.env.APIFY_API_KEY
  if (!token) {
    throw new Error('APIFY_TOKEN (or APIFY_API_KEY) is not set — brand-kit ingestion is unavailable.')
  }
  return token
}

export function isApifyConfigured(): boolean {
  return Boolean(process.env.APIFY_TOKEN ?? process.env.APIFY_API_KEY)
}

/** Server-only. NEVER `NEXT_PUBLIC_` — this token can spend money. */
export function apifyClient(): ApifyClient {
  return new ApifyClient({ token: apifyToken() })
}

export const ACTORS = {
  instagram: 'apify/instagram-profile-scraper',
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

  const run = await client.actor(actorId).start(buildActorInput(input), {
    // OUR timeout, not the actor's seven-day default.
    timeout: RUN_TIMEOUT_SECS,
    // THE cost cap. `maxItems` does nothing on PAY_PER_EVENT actors.
    maxTotalChargeUsd: MAX_CHARGE_USD,
    webhooks: [
      {
        eventTypes: ['ACTOR.RUN.SUCCEEDED', 'ACTOR.RUN.FAILED', 'ACTOR.RUN.TIMED_OUT', 'ACTOR.RUN.ABORTED'],
        requestUrl: input.webhookUrl,
        headersTemplate: JSON.stringify({ 'x-apify-secret': input.webhookSecret }),
      },
    ],
  })

  return { externalRunId: run.id, actorId }
}

/** The per-actor input shape. Kept together so the two actors' quirks live in one place. */
function buildActorInput(input: StartIngestInput): Record<string, unknown> {
  if (input.sourceType === 'instagram') {
    const handle = input.sourceRef.trim().replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/$/, '')
    return {
      usernames: [handle],
      resultsLimit: 30,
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
