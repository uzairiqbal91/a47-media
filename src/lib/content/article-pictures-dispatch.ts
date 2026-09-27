import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { articlePicturesWorkflow } from '@/workflows/article-pictures'
import { markArticlePicturesNotStarted } from './article-pictures'

/**
 * ENG-859 — hand a saved article's pictures to the background job, and return.
 *
 * Never throws and never waits for a picture: the article is already saved and gated, and its
 * reply must not depend on this. If the job cannot be queued the cover is marked `failed` on the
 * spot, because nothing else would ever paint it.
 */
export async function startArticlePictures(
  client: SupabaseClient,
  input: { contentOutputId: string; bodyImages: boolean },
  workflow: typeof articlePicturesWorkflow | { workflowId: string } = articlePicturesWorkflow,
): Promise<{ started: boolean }> {
  try {
    const enqueued = await enqueueWorkflowRun(
      workflow,
      { contentOutputId: input.contentOutputId, claimToken: randomUUID(), bodyImages: input.bodyImages },
      { label: '[article-pictures]', context: { contentOutputId: input.contentOutputId } },
    )
    if (enqueued.started) return { started: true }
  } catch (error) {
    console.error('[article-pictures] start threw', {
      contentOutputId: input.contentOutputId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
  try {
    await markArticlePicturesNotStarted(client, input.contentOutputId)
  } catch (error) {
    // Still never thrown at the article: the sweep settles a cover nobody marked.
    console.error('[article-pictures] could not mark the unstarted cover', {
      contentOutputId: input.contentOutputId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
  return { started: false }
}
