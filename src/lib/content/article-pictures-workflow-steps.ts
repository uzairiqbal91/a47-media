import type { SupabaseClient } from '@supabase/supabase-js'

import { createServiceClient } from '@/lib/supabase/service'
import {
  claimArticlePictures,
  paintArticleBodyImages,
  paintArticleCover,
  type ArticlePicturesJob,
} from './article-pictures'

/**
 * ENG-859 — the durable steps of `articlePicturesWorkflow`. The logic lives in `article-pictures.ts`;
 * these only open a service client inside the step, which is where Node work belongs.
 */

export async function claimArticlePicturesStep(job: ArticlePicturesJob) {
  'use step'
  // Reads and one compare-and-set, no paid call: safe to retry with the default policy.
  return claimArticlePictures(await createServiceClient(), job)
}

/**
 * ENG-1627 — a step runs in its own invocation, outside the piece's cost scope: the pictures' AI calls
 * are recorded against the piece's run, client, user and agent task from its rows. A read that fails
 * paints anyway, unattributed (never a lost picture for a missing tag).
 */
async function inPieceCostScope<T>(client: SupabaseClient, job: ArticlePicturesJob, paint: () => Promise<T>): Promise<T> {
  // Review: a module that fails to load paints too, unattributed.
  const scope = await Promise.all([
    import('@/lib/ai/cost-attribution-context'),
    import('@/lib/costs/attribution'),
  ]).catch(() => null)
  if (!scope) return paint()
  const [{ withCostAttribution }, { runCostAttribution }] = scope
  const attribution = await (async () => {
    const { data: row } = await client.from('content_outputs').select('run_id, client_workspace_id').eq('id', job.contentOutputId).maybeSingle()
    const piece = row as { run_id?: string | null; client_workspace_id?: string | null } | null
    if (!piece?.run_id) return piece?.client_workspace_id ? { workspaceId: piece.client_workspace_id } : null
    const { data: run } = await client.from('runs').select('client_workspace_id, publisher_id, metadata').eq('id', piece.run_id).maybeSingle()
    return runCostAttribution(piece.run_id, (run as Parameters<typeof runCostAttribution>[1]) ?? { client_workspace_id: piece.client_workspace_id })
  })().catch(() => null)
  return withCostAttribution(attribution, paint)
}

export async function paintArticleCoverStep(job: ArticlePicturesJob) {
  'use step'
  const client = await createServiceClient()
  return inPieceCostScope(client, job, () => paintArticleCover(client, job))
}
// The cover is a paid picture call with no idempotency key on the provider side: never retry it.
paintArticleCoverStep.maxRetries = 0

export async function paintArticleBodyImagesStep(job: ArticlePicturesJob) {
  'use step'
  const client = await createServiceClient()
  return inPieceCostScope(client, job, () => paintArticleBodyImages(client, job))
}
// The same, for the in-body pictures (each AI fallback is a paid call).
paintArticleBodyImagesStep.maxRetries = 0
