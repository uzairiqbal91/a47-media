import type { SupabaseClient } from '@supabase/supabase-js'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { previewMp4Buffer } from '@/lib/ops/preview-media-fixtures'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { uploadVideoToStorage } from '@/lib/storage/upload-video'

export { PREVIEW_MOCK_FILTER_COLUMN, PREVIEW_MOCK_OPTION } from '@/lib/ai/preview-mock-video-flag'

/** Shown when every fake write failed. Each row was failed and refunded on its own path. */
export const PREVIEW_MOCK_START_FAILED_MESSAGE = 'The video could not start. You were not charged.'

/**
 * Test-only switch for screenshot proof: makes the fake write fail. Read only on a deployment
 * that mocks vendors (`previewVendorsMustMock()`), so production and staging ignore it.
 */
export const PREVIEW_MOCK_FAIL_HEADER = 'x-a47-preview-mock-fail'

export function previewMockWriteShouldFail(headers: Headers): boolean {
  return previewVendorsMustMock() && headers.get(PREVIEW_MOCK_FAIL_HEADER) === 'storage'
}

export interface PreviewMockStartResult {
  completed: string[]
  /** Marked failed and the charge was given back. */
  failed: string[]
  /** Still charged, or the fail write did not land. Never described as completed or refunded. */
  unresolved: string[]
}

/**
 * What the preview start route may tell the caller.
 * "You were not charged" only when every row was failed and refunded.
 * `completed` only when every row's completion write returned a row.
 */
export function previewMockHttpResult(result: PreviewMockStartResult): {
  httpStatus: number
  body: Record<string, unknown>
} {
  if (result.unresolved.length > 0) {
    return {
      httpStatus: 500,
      body: {
        ids: result.completed,
        status: 'failed',
        error: 'The video could not start.',
        failed: result.failed,
        unresolved: result.unresolved,
      },
    }
  }
  if (result.completed.length === 0) {
    return {
      httpStatus: 500,
      body: { ids: result.failed, status: 'failed', error: PREVIEW_MOCK_START_FAILED_MESSAGE },
    }
  }
  if (result.failed.length > 0) {
    return {
      httpStatus: 200,
      body: { ids: result.completed, status: 'partial', failed: result.failed },
    }
  }
  return { httpStatus: 200, body: { ids: result.completed, status: 'completed' } }
}

/**
 * The amount to give back. The route stores this same number on `credit_cost` and deducts
 * `perVideoCost` per row, including a Seedance 2.5 hold. An overflow quote replaces
 * `perVideoCost` before the insert, and settlement has not run, so the stored cost is the hold.
 * Prefer the row when it is present: `refund_credits` rejects an amount above `credit_cost`.
 */
function refundAmount(storedCost: unknown, perVideoCost: number): number {
  if (typeof storedCost === 'number' && Number.isFinite(storedCost) && storedCost >= 0) return storedCost
  return perVideoCost
}

async function failAndRefund(
  client: SupabaseClient,
  rowId: string,
  publisherId: string,
  perVideoCost: number,
): Promise<'failed' | 'unresolved'> {
  const { data: failedRow, error: failErr } = await client
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: PREVIEW_MOCK_START_FAILED_MESSAGE })
    .eq('id', rowId)
    .eq('status', 'pending')
    .select('id, credit_cost')
    .maybeSingle()
  if (failErr || !failedRow) {
    console.error('[ai-videos] Preview mock fail write failed for row', rowId, ':', failErr?.message ?? 'no pending row')
    return 'unresolved'
  }
  const amount = refundAmount(failedRow.credit_cost, perVideoCost)
  if (amount <= 0) return 'failed'
  const refunded = await refundVideoCredits(client, rowId, publisherId, amount, 'preview start failed')
  if (refunded) return 'failed'
  const { data: after, error: readErr } = await client
    .from('ai_video_generations')
    .select('credits_refunded, credit_cost')
    .eq('id', rowId)
    .maybeSingle()
  if (!readErr && (after?.credits_refunded === true || (typeof after?.credit_cost === 'number' && after.credit_cost <= 0))) {
    return 'failed'
  }
  console.error('[ai-videos] Preview mock refund did not land for row', rowId)
  return 'unresolved'
}

/**
 * Write the fake video for each row on its own. A row whose write or completion update fails is
 * marked failed and refunded through `refundVideoCredits` (the video's own refund path).
 */
export async function completePreviewMockRows(
  client: SupabaseClient,
  input: { rowIds: string[]; publisherId: string; perVideoCost: number; forceWriteFailure?: boolean },
): Promise<PreviewMockStartResult> {
  const { rowIds, publisherId, perVideoCost, forceWriteFailure = false } = input
  const outcomes = await Promise.all(rowIds.map(async (rowId) => {
    if (!forceWriteFailure) {
      try {
        const uploaded = await uploadVideoToStorage(previewMp4Buffer(), publisherId, rowId, client)
        const { data: completedRow, error: completeErr } = await client
          .from('ai_video_generations')
          .update({
            status: 'completed',
            video_url: uploaded.videoUrl,
            provider_video_url: uploaded.videoUrl,
            storage_path: uploaded.storagePath,
            storage_provider: uploaded.storageProvider,
            reupload_status: 'completed',
            completed_at: new Date().toISOString(),
            completed_via: 'sync',
          })
          .eq('id', rowId)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle()
        if (!completeErr && completedRow) return 'completed' as const
        console.error('[ai-videos] Preview mock completion write failed for row', rowId, ':', completeErr ?? 'no pending row')
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        console.error('[ai-videos] Preview mock write failed for row', rowId, ':', detail)
      }
    }
    return failAndRefund(client, rowId, publisherId, perVideoCost)
  }))

  const result: PreviewMockStartResult = { completed: [], failed: [], unresolved: [] }
  outcomes.forEach((outcome, index) => {
    const rowId = rowIds[index]
    if (outcome === 'completed') result.completed.push(rowId)
    else if (outcome === 'failed') result.failed.push(rowId)
    else result.unresolved.push(rowId)
  })
  return result
}
