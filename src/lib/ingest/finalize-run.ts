import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchDatasetItems, type FetchedRun } from '@/lib/ingest/apify'
import { isUsableDataset } from '@/lib/ingest/schemas'
import { collectImagesFromDataset } from '@/lib/ingest/collect-images'
import { mirrorAll, mirrorRunUpdate } from '@/lib/ingest/mirror-images'
import { storeVisualIdentityFromIngest } from '@/lib/ingest/store-visual-identity'
import { scoreIngestRunAssets } from '@/lib/ingest/score-brand-asset'

export interface ClaimedIngestRun {
  id: string
  brand_kit_id: string
  client_workspace_id: string | null
  source_type: string
}

export type FinalizeIngestResult = 'completed' | 'failed'

/**
 * Settle one already-claimed, terminal Apify run.
 *
 * Both the scheduled lost-webhook reconciler and the workspace-local polling bridge use this
 * function. Keeping the expensive mirror → identity → scoring sequence here prevents local
 * development from becoming a second ingestion implementation.
 */
export async function finalizeClaimedIngestRun(
  service: SupabaseClient,
  row: ClaimedIngestRun,
  run: FetchedRun,
): Promise<FinalizeIngestResult> {
  if (run.status !== 'SUCCEEDED' || !run.defaultDatasetId) {
    await markIngestRunFailed(service, row.id, 'actor_error', run.usageTotalUsd)
    return 'failed'
  }

  const items = await fetchDatasetItems(run.defaultDatasetId)
  if (!isUsableDataset(items)) {
    await markIngestRunFailed(service, row.id, 'private_or_unavailable', run.usageTotalUsd)
    return 'failed'
  }

  const images = collectImagesFromDataset(row.source_type, items)
  const mirrorResult = await mirrorAll(
    service,
    images.map((img) => ({
      brandKitId: row.brand_kit_id,
      clientWorkspaceId: row.client_workspace_id,
      ingestRunId: row.id,
      sourceUrl: img.url,
      kind: img.kind,
      caption: img.caption,
      sourceType: row.source_type as 'instagram' | 'youtube' | 'website',
      sourcePostUrl: img.sourcePostUrl,
      sourcePostKey: img.sourcePostKey,
      sourceTimestamp: img.sourceTimestamp,
      slideIndex: img.slideIndex,
      slideCount: img.slideCount,
    })),
  )

  await storeVisualIdentityFromIngest(service, {
    brandKitId: row.brand_kit_id,
    ingestRunId: row.id,
  })

  await service
    .from('brand_kit_ingest_runs')
    .update({
      ...mirrorRunUpdate(mirrorResult),
      item_count: items.length,
      cost_usd: run.usageTotalUsd,
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id)

  // Best-effort enrichment after the run is terminal. A slow model call must not strand the run.
  await scoreIngestRunAssets(service, row.id)
  return 'completed'
}

export async function markIngestRunFailed(
  service: SupabaseClient,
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
}
