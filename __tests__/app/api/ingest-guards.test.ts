/**
 * The two internet-facing doors into brand-kit ingestion, and the guards on them.
 *
 * Both drive PAID Apify work and mutate ingest state, so neither is a passive endpoint. Neither
 * had a test, which is exactly how the first bug below reached review.
 *
 * ─── 1. The cron must FAIL CLOSED ───
 *
 * It shipped as:
 *
 *     if (cronSecret && auth !== `Bearer ${cronSecret}`) return 403
 *
 * `&&` short-circuits. With `CRON_SECRET` unset the check is SKIPPED ENTIRELY and the endpoint is
 * world-callable. Every pre-existing cron in this repo uses `if (!cronSecret || ...)`. A security
 * control whose whole job is to survive a misconfiguration must not disable itself on one — and
 * the case that matters is precisely the one nobody tests, because it only happens when someone
 * forgets the env var.
 *
 * ─── 2. The webhook must never trust the payload ───
 *
 * A forged webhook that could name its own dataset would become a brand kit, which becomes an
 * Editorial Guideline, which is loaded into the agent's system prompt as ground truth. The
 * handler accepts only the RUN id, looks up OUR row for it, and asks Apify what that run's
 * dataset actually is.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/ingest/apify', () => ({
  isApifyConfigured: vi.fn(() => true),
  fetchRun: vi.fn(),
  fetchDatasetItems: vi.fn(),
}))
vi.mock('@/lib/ingest/schemas', () => ({ isUsableDataset: vi.fn(() => true) }))
vi.mock('@/lib/ingest/collect-images', () => ({ collectImagesFromDataset: vi.fn(() => []) }))
vi.mock('@/lib/ingest/mirror-images', () => ({
  mirrorAll: vi.fn(async () => ({ mirrored: 0, skipped: 0 })),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { fetchRun } from '@/lib/ingest/apify'
import { GET as ingestReconcile } from '@/app/api/cron/ingest-reconcile/route'
import { POST as apifyWebhook } from '@/app/api/webhook/apify/route'

const SECRET = 'shhh-cron'
const HOOK_SECRET = 'shhh-webhook'

/** Enough of a Supabase double that the routes can run past their guards. */
function stubService(rows: unknown[] = []) {
  const builder: Record<string, unknown> = {}
  for (const m of ['select', 'in', 'not', 'lt', 'eq', 'is', 'order', 'limit', 'update']) {
    builder[m] = () => builder
  }
  builder.maybeSingle = async () => ({ data: null, error: null })
  builder.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(resolve)
  return { from: () => builder }
}

const ORIGINAL = { ...process.env }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createServiceClient).mockResolvedValue(stubService() as never)
})
afterEach(() => {
  process.env = { ...ORIGINAL }
})

describe('GET /api/cron/ingest-reconcile — fails CLOSED', () => {
  it('401s when CRON_SECRET is UNSET — the case the old `cronSecret && ...` guard skipped entirely', async () => {
    delete process.env.CRON_SECRET

    const res = await ingestReconcile(
      new NextRequest('http://localhost/api/cron/ingest-reconcile'),
    )

    // The whole point. With the old guard this returned 200 and did the work, for anyone.
    expect(res.status).toBe(401)
    // And it must not have reached Apify.
    expect(vi.mocked(fetchRun)).not.toHaveBeenCalled()
  })

  it('401s on a wrong bearer', async () => {
    process.env.CRON_SECRET = SECRET

    const res = await ingestReconcile(
      new NextRequest('http://localhost/api/cron/ingest-reconcile', {
        headers: { authorization: 'Bearer not-the-secret' },
      }),
    )

    expect(res.status).toBe(401)
    expect(vi.mocked(fetchRun)).not.toHaveBeenCalled()
  })

  it('401s when the header is missing entirely', async () => {
    process.env.CRON_SECRET = SECRET

    const res = await ingestReconcile(
      new NextRequest('http://localhost/api/cron/ingest-reconcile'),
    )

    expect(res.status).toBe(401)
  })

  it('ADMITS the real Vercel cron', async () => {
    process.env.CRON_SECRET = SECRET
    process.env.APIFY_TOKEN = 'tok'

    const res = await ingestReconcile(
      new NextRequest('http://localhost/api/cron/ingest-reconcile', {
        headers: { authorization: `Bearer ${SECRET}` },
      }),
    )

    expect(res.status).toBe(200)
  })
})

describe('POST /api/webhook/apify — the door Apify knocks on', () => {
  function hook(body: unknown, secret?: string) {
    return new NextRequest('http://localhost/api/webhook/apify', {
      method: 'POST',
      headers: secret ? { 'x-apify-secret': secret } : {},
      body: JSON.stringify(body),
    })
  }

  it('503s — refusing EVERY callback — when APIFY_WEBHOOK_SECRET is unset', async () => {
    delete process.env.APIFY_WEBHOOK_SECRET

    const res = await apifyWebhook(hook({ resource: { id: 'run-1' } }, 'anything'))

    // Not 200-and-carry-on. An unconfigured secret means we cannot authenticate anyone, so we
    // authenticate no one.
    expect(res.status).toBe(503)
  })

  it('403s a wrong secret', async () => {
    process.env.APIFY_WEBHOOK_SECRET = HOOK_SECRET

    const res = await apifyWebhook(hook({ resource: { id: 'run-1' } }, 'wrong'))

    expect(res.status).toBe(403)
    expect(vi.mocked(fetchRun)).not.toHaveBeenCalled()
  })

  it('403s a MISSING secret header', async () => {
    process.env.APIFY_WEBHOOK_SECRET = HOOK_SECRET

    const res = await apifyWebhook(hook({ resource: { id: 'run-1' } }))

    expect(res.status).toBe(403)
    expect(vi.mocked(fetchRun)).not.toHaveBeenCalled()
  })

  it('IGNORES a webhook naming a run we never started — without confirming the id exists', async () => {
    process.env.APIFY_WEBHOOK_SECRET = HOOK_SECRET
    // stubService() resolves maybeSingle -> { data: null }, i.e. no row for this run.

    const res = await apifyWebhook(hook({ resource: { id: 'run-we-never-started' } }, HOOK_SECRET))

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ ignored: 'unknown_run' })
    // Never asked Apify about a run that is not ours.
    expect(vi.mocked(fetchRun)).not.toHaveBeenCalled()
  })

  it('400s a payload with no run id — the ONE field it accepts from the wire', async () => {
    process.env.APIFY_WEBHOOK_SECRET = HOOK_SECRET

    const res = await apifyWebhook(hook({ resource: {} }, HOOK_SECRET))

    expect(res.status).toBe(400)
  })
})
