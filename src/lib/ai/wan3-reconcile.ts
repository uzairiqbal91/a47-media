import type { SupabaseClient } from '@supabase/supabase-js'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'

export type Wan3ReconciliationStatus =
  | 'applied'
  | 'no-adjustment'
  | 'absorbed-overage'
  | 'missing-usage'

export type Wan3ReconciliationDecision = {
  status: Wan3ReconciliationStatus
  finalCredits?: number
  refundCredits?: number
}

type Wan3BillingRow = {
  id: string
  publisher_id: string
  credit_cost: number
  model: string
  options?: unknown
  usage_reconciliation_status?: string | null
}

function roundUsageSeconds(seconds: number): number {
  return Math.max(1, Math.round(seconds))
}

function resolutionFromOptions(options: unknown): string {
  if (options && typeof options === 'object') {
    const resolution = (options as Record<string, unknown>).resolution
    if (typeof resolution === 'string') return resolution
  }
  return '720P'
}

function wan3OptionsHaveReferenceVideo(options: unknown): boolean {
  if (!options || typeof options !== 'object') return false
  const media = (options as Record<string, unknown>).media
  if (!Array.isArray(media)) return false
  return media.some((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    const type = (entry as Record<string, unknown>).type
    return type === 'video' || type === 'reference_video'
  })
}

function rowNeedsWan3Settlement(row: Wan3BillingRow): boolean {
  const status = row.usage_reconciliation_status
  if (status === 'pending' || status === 'missing-usage' || status === 'retryable-error') return true
  if (status === 'applied' || status === 'no-adjustment' || status === 'absorbed-overage') return false
  return wan3OptionsHaveReferenceVideo(row.options)
}

export function decideWan3Reconciliation(
  reservedCredits: number,
  inputVideoDuration: number | undefined,
  outputVideoDuration: number | undefined,
  resolution: string,
): Wan3ReconciliationDecision {
  if (
    inputVideoDuration === undefined
    || outputVideoDuration === undefined
    || !Number.isFinite(inputVideoDuration)
    || !Number.isFinite(outputVideoDuration)
  ) {
    return { status: 'missing-usage' }
  }

  const finalCredits = calculateVideoCreditCost(
    'wan3.0-r2v',
    roundUsageSeconds(outputVideoDuration),
    resolution,
    roundUsageSeconds(inputVideoDuration),
  )
  if (finalCredits < reservedCredits) {
    return {
      status: 'applied',
      finalCredits,
      refundCredits: reservedCredits - finalCredits,
    }
  }
  if (finalCredits === reservedCredits) return { status: 'no-adjustment', finalCredits }
  return { status: 'absorbed-overage', finalCredits: reservedCredits }
}

export async function reconcileWan3Completion(
  client: SupabaseClient,
  row: Wan3BillingRow,
  inputVideoDuration: number | undefined,
  outputVideoDuration: number | undefined,
): Promise<Wan3ReconciliationStatus | 'retryable-error' | 'not-applicable'> {
  if (row.model !== 'wan3.0-r2v') return 'not-applicable'

  const decision = decideWan3Reconciliation(
    row.credit_cost,
    inputVideoDuration,
    outputVideoDuration,
    resolutionFromOptions(row.options),
  )
  if (decision.status === 'missing-usage') {
    if (!rowNeedsWan3Settlement(row)) return 'not-applicable'
    await client.from('ai_video_generations').update({ usage_reconciliation_status: 'missing-usage' }).eq('id', row.id)
    return decision.status
  }

  if (decision.refundCredits) {
    const inputSeconds = roundUsageSeconds(Number(inputVideoDuration))
    const outputSeconds = roundUsageSeconds(Number(outputVideoDuration))
    const { error } = await client.rpc('adjust_ai_video_credits', {
      p_publisher_id: row.publisher_id,
      p_video_gen_id: row.id,
      p_amount: decision.refundCredits,
      p_description: `WAN 3.0 usage adjustment — ${inputSeconds}s input + ${outputSeconds}s output — ${decision.refundCredits} credits`,
    })
    if (error) {
      await client.from('ai_video_generations').update({ usage_reconciliation_status: 'retryable-error' }).eq('id', row.id)
      return 'retryable-error'
    }
  }

  const { error: persistError } = await client.from('ai_video_generations').update({
    usage_reconciliation_status: decision.status,
    usage_reconciled_at: new Date().toISOString(),
  }).eq('id', row.id)
  return persistError ? 'retryable-error' : decision.status
}
