import { timingSafeEqual } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { fetchDatasetItems, fetchRun } from '@/lib/ingest/apify'
import { isUsableDataset } from '@/lib/ingest/schemas'
import { collectImagesFromDataset } from '@/lib/ingest/collect-images'
import { mirrorAll, mirrorRunUpdate } from '@/lib/ingest/mirror-images'
import { storeVisualIdentityFromIngest } from '@/lib/ingest/store-visual-identity'
import { scoreIngestRunAssets } from '@/lib/ingest/score-brand-asset'

/**
 * POST /api/webhook/apify
 *
 * Five things, each of which fails SILENTLY if skipped.
 *
 * 1. **Auth on a header, not the URL.** A URL-borne secret is written verbatim into Vercel's
 *    request logs, into any proxy in front of them, and into error breadcrumbs.
 * 2. **Never trust ids in the payload.** We accept only the RUN id, look up OUR OWN row for
 *    it, and then ask Apify what that run's dataset actually is. Believe the payload's dataset
 *    id and a forged webhook points us at an attacker's dataset — which becomes a brand kit,
 *    which becomes an Editorial Guideline, which is loaded into the agent's system prompt as
 *    ground truth.
 * 3. **`SUCCEEDED` is not success.** A private profile scrapes cleanly and produces nothing.
 * 4. **Mirror images in the same turn.** IG CDN URLs are signed and expire.
 * 5. **CAS the claim.** Apify retries 11× over 32 hours; the same webhook WILL arrive twice.
 */

export const maxDuration = 300

export async function POST(req: NextRequest) {
  const secret = process.env.APIFY_WEBHOOK_SECRET
  if (!secret) {
    console.error('[apify-webhook] APIFY_WEBHOOK_SECRET is unset — refusing every callback')
    return NextResponse.json({ error: 'not_configured' }, { status: 503 })
  }

  // 1. Header auth, constant-time. A `===` here leaks the secret one byte at a time.
  const presented = req.headers.get('x-apify-secret') ?? ''
  if (!constantTimeEqual(presented, secret)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }

  const payload = (await req.json().catch(() => null)) as {
    eventType?: string
    resource?: { id?: string; status?: string }
  } | null

  const externalRunId = payload?.resource?.id
  if (!externalRunId) {
    return NextResponse.json({ error: 'missing run id' }, { status: 400 })
  }

  const service = await createServiceClient()

  // 2. OUR row, found by the only id we accept from the payload. A webhook naming a run we
  // never started gets nothing — not an error that confirms the id's existence, just nothing.
  const { data: row } = await service
    .from('brand_kit_ingest_runs')
    .select('id, brand_kit_id, client_workspace_id, status, source_type')
    .eq('external_run_id', externalRunId)
    .maybeSingle()

  if (!row) {
    console.warn('[apify-webhook] webhook for a run we did not start:', externalRunId)
    return NextResponse.json({ ok: true, ignored: 'unknown_run' })
  }

  const ingest = row as {
    id: string
    brand_kit_id: string
    client_workspace_id: string | null
    status: string
    source_type: string
  }

  // 5. CAS: `running` → `ingesting`. A transition to a DIFFERENT state, so a second delivery
  // matches nothing. (This codebase once shipped `SET status='processing' WHERE
  // status='processing'` — both racers matched, and the mock said it was fine.)
  const { data: claimed } = await service
    .from('brand_kit_ingest_runs')
    .update({ status: 'ingesting', updated_at: new Date().toISOString() })
    .eq('id', ingest.id)
    .eq('status', 'running')
    .select('id')
    .maybeSingle()

  if (!claimed) {
    return NextResponse.json({ ok: true, ignored: 'already_claimed' })
  }

  try {
    // 2 (cont.) Ask APIFY what this run's dataset is. Never the payload.
    const run = await fetchRun(externalRunId)
    if (!run || !run.defaultDatasetId) {
      return await fail(service, ingest.id, 'actor_error', run?.usageTotalUsd ?? null)
    }

    if (run.status !== 'SUCCEEDED') {
      return await fail(service, ingest.id, 'actor_error', run.usageTotalUsd)
    }

    const items = await fetchDatasetItems(run.defaultDatasetId)

    // 3. SUCCEEDED is not success.
    if (!isUsableDataset(items)) {
      return await fail(service, ingest.id, 'private_or_unavailable', run.usageTotalUsd)
    }

    // 4. Mirror every image, now, through the hardened fetcher.
    const images = collectImagesFromDataset(ingest.source_type, items)
    const mirrorResult = await mirrorAll(
      service,
      images.map((img) => ({
        brandKitId: ingest.brand_kit_id,
        clientWorkspaceId: ingest.client_workspace_id,
        ingestRunId: ingest.id,
        sourceUrl: img.url,
        kind: img.kind,
        caption: img.caption,
        sourceType: ingest.source_type as 'instagram' | 'youtube' | 'website',
        sourcePostUrl: img.sourcePostUrl,
        sourcePostKey: img.sourcePostKey,
        sourceTimestamp: img.sourceTimestamp,
        slideIndex: img.slideIndex,
        slideCount: img.slideCount,
      })),
    )

    // Read the client's visual identity from what we just mirrored, and store it on the brand kit.
    // Best-effort and non-throwing — it must not fail an ingest whose images are already in.
    await storeVisualIdentityFromIngest(service, {
      brandKitId: ingest.brand_kit_id,
      ingestRunId: ingest.id,
    })

    await service
      .from('brand_kit_ingest_runs')
      .update({
        ...mirrorRunUpdate(mirrorResult),
        item_count: items.length,
        cost_usd: run.usageTotalUsd,
        updated_at: new Date().toISOString(),
      })
      .eq('id', ingest.id)

    // #345: score each reference image for text density so the read gate keeps text-heavy refs out
    // of Seedream conditioning. Best-effort — unscored assets fail open (still usable). Runs AFTER
    // the run is marked `completed` so a slow/killed scoring pass can never leave the run non-terminal
    // (which would make ingest-reconcile re-process it and re-spend the visual-identity + scoring calls).
    await scoreIngestRunAssets(service, ingest.id)

    console.log(
      `[apify-webhook] ${ingest.source_type} ingest ${ingest.id}: ${items.length} items, ` +
        `${mirrorResult.mirrored} new, ${mirrorResult.reused} reused, ` +
        `${mirrorResult.skipped} skipped, ${mirrorResult.truncated} truncated, ` +
        `$${run.usageTotalUsd ?? 0}`,
    )

    return NextResponse.json({ ok: true, ...mirrorResult })
  } catch (e) {
    console.error('[apify-webhook] ingest failed:', (e as Error).message)
    return await fail(service, ingest.id, 'actor_error', null)
  }
}

async function fail(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  id: string,
  reason: string,
  costUsd: number | null,
) {
  await service
    .from('brand_kit_ingest_runs')
    .update({
      status: 'failed',
      failure_reason: reason,
      cost_usd: costUsd,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    // ─── Only fail a run we still HOLD ───
    //
    // Without this guard the update matches on `id` alone, so it can drag a `completed` run
    // BACKWARDS to `failed`. That is not hypothetical: the reconciler cron also works
    // `ingesting` rows, so on a long scrape it can finish and mark the run `completed` while
    // this handler is still mirroring. If the handler then throws — a transient Supabase blip
    // inside `persistAsset` propagates to the outer catch — it overwrites `completed` with
    // `failed`, `cost_usd = NULL`.
    //
    // The Apify cost is then lost, and the operator sees a FAILED ingest whose assets are all
    // sitting in the bucket. And `failed` is not in the reconciler's scan set, so it never
    // self-heals.
    //
    // The claim we took above is `running → ingesting`. This is the matching release: fail only
    // from the state we claimed.
    .eq('status', 'ingesting')

  // 200, deliberately. The run is terminal on our side; making Apify retry 11 more times over
  // 32 hours against a private profile helps nobody.
  return NextResponse.json({ ok: true, failed: reason })
}

/** Constant-time compare that does not leak the secret's length either. */
function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) {
    // Still burn a comparison so the timing does not distinguish "wrong length" from "wrong
    // bytes". The length itself is not secret; the early return would be a free oracle.
    timingSafeEqual(bufB, bufB)
    return false
  }
  return timingSafeEqual(bufA, bufB)
}
