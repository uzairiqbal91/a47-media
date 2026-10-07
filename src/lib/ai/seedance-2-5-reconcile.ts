import {
  calculateSeedance25FinalCredits,
  seedance25ResolutionForPolicy,
  type Seedance25BillableResolution,
  type Seedance25InputTier,
} from '@/lib/ai/seedance-2-5-pricing'
import type { SupabaseClient } from '@supabase/supabase-js'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'

export type Seedance25ReconciliationStatus =
  | 'applied'
  | 'no-adjustment'
  | 'absorbed-overage'
  | 'missing-usage'

export type Seedance25ReconciliationDecision = {
  status: Seedance25ReconciliationStatus
  finalCredits?: number
  refundCredits?: number
}

export function decideSeedance25Reconciliation(
  reservedCredits: number,
  totalTokens: number | undefined,
  tier: Seedance25InputTier,
  resolution: Seedance25BillableResolution = '720p',
): Seedance25ReconciliationDecision {
  if (totalTokens === undefined) return { status: 'missing-usage' }
  const finalCredits = calculateSeedance25FinalCredits(totalTokens, tier, resolution)
  if (finalCredits === null) return { status: 'missing-usage' }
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

type Seedance25BillingRow = {
  id: string
  publisher_id: string
  model: string
  credit_cost: number
  billing_input_tier?: string | null
  billing_policy_version?: string | null
}

function isSeedance25Tier(value: unknown): value is Seedance25InputTier {
  return value === 'with-reference-video' || value === 'without-reference-video'
}

export async function reconcileSeedance25Completion(
  client: SupabaseClient,
  row: Seedance25BillingRow,
  totalTokens: number | undefined,
): Promise<Seedance25ReconciliationStatus | 'retryable-error' | 'not-applicable'> {
  if (row.model !== 'seedance-2-5') return 'not-applicable'
  // ENG-1141 — the vendor cost from BytePlus's own token count. The settlement retry calls this
  // again for the same video; the ledger's (provider, generation id) key keeps it one row.
  recordVideoGenerationCost(client, row.id, { tokens: totalTokens })
  if (!isSeedance25Tier(row.billing_input_tier)) {
    await client.from('ai_video_generations').update({ usage_reconciliation_status: 'retryable-error' }).eq('id', row.id)
    return 'retryable-error'
  }

  const decision = decideSeedance25Reconciliation(
    row.credit_cost,
    totalTokens,
    row.billing_input_tier,
    seedance25ResolutionForPolicy(row.billing_policy_version),
  )
  if (decision.status === 'missing-usage') {
    await client.from('ai_video_generations').update({ usage_reconciliation_status: 'missing-usage' }).eq('id', row.id)
    return decision.status
  }

  if (decision.refundCredits) {
    const { error } = await client.rpc('adjust_ai_video_credits', {
      p_publisher_id: row.publisher_id,
      p_video_gen_id: row.id,
      p_amount: decision.refundCredits,
      p_description: `Seedance 2.5 usage adjustment — ${totalTokens} tokens — ${decision.refundCredits} credits`,
    })
    if (error) {
      await client.from('ai_video_generations').update({ usage_reconciliation_status: 'retryable-error' }).eq('id', row.id)
      return 'retryable-error'
    }
  }

  const { error: persistError } = await client.from('ai_video_generations').update({
    provider_total_tokens: totalTokens,
    usage_reconciliation_status: decision.status,
    usage_reconciled_at: new Date().toISOString(),
  }).eq('id', row.id)
  return persistError ? 'retryable-error' : decision.status
}
