import type { SupabaseClient } from '@supabase/supabase-js'

import { looksLikeExplicitRemember } from './detect'
import { distillExplicitPreference } from './distill'
import { upsertExplicitPreference } from './store'
import { createServiceClient } from '@/lib/supabase/service'
import type { PreferenceNapInput, RecordExplicitResult } from './types'

export type PreferenceNapResult =
  | { status: 'skipped'; reason: string }
  | { status: 'recorded' }
  | { status: 'duplicate' }

export async function recordExplicitPreference(input: {
  client: SupabaseClient
  workspaceId: string
  actorUserId: string
  conversationId: string | null
  candidate: string
}): Promise<RecordExplicitResult> {
  const distilled = await distillExplicitPreference(input.candidate)
  if (!distilled.keep) {
    return { status: 'dropped', drop_reason: distilled.drop_reason || 'dropped' }
  }

  const outcome = await upsertExplicitPreference(input.client, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    conversationId: input.conversationId,
    ruleText: distilled.rule_text,
    signature: distilled.signature,
  })
  return {
    status: outcome,
    rule_text: distilled.rule_text,
    signature: distilled.signature,
  }
}

export async function runPreferenceNap(input: PreferenceNapInput): Promise<PreferenceNapResult> {
  if (!looksLikeExplicitRemember(input.userMessage)) {
    return { status: 'skipped', reason: 'no_trigger' }
  }

  const client = await createServiceClient()
  const outcome = await recordExplicitPreference({
    client,
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    conversationId: input.conversationId,
    candidate: input.userMessage,
  })
  if (outcome.status === 'dropped') {
    return { status: 'skipped', reason: outcome.drop_reason }
  }
  return { status: outcome.status }
}
