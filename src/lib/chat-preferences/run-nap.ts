import type { SupabaseClient } from '@supabase/supabase-js'

import { looksLikeExplicitRemember } from './detect'
import { distillExplicitPreference, distillPassivePreference } from './distill'
import {
  insertDreamedPreference,
  loadChatPreferences,
  loadRecentUserMessages,
  upsertExplicitPreference,
} from './store'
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

async function runPassiveNap(input: PreferenceNapInput): Promise<PreferenceNapResult> {
  if (!input.conversationId) {
    return { status: 'skipped', reason: 'no_conversation' }
  }

  const client = await createServiceClient()
  const [window, existing] = await Promise.all([
    loadRecentUserMessages(client, input.conversationId),
    loadChatPreferences(client, input.workspaceId),
  ])
  if (window.length === 0) {
    return { status: 'skipped', reason: 'empty_window' }
  }

  const distilled = await distillPassivePreference(
    window,
    existing.map((pref) => pref.signature),
  )
  if (!distilled.keep) {
    return { status: 'skipped', reason: distilled.drop_reason || 'dropped' }
  }

  const outcome = await insertDreamedPreference(client, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    conversationId: input.conversationId,
    ruleText: distilled.rule_text,
    signature: distilled.signature,
  })
  return { status: outcome }
}

export async function runPreferenceNap(input: PreferenceNapInput): Promise<PreferenceNapResult> {
  const kind =
    input.kind ?? (looksLikeExplicitRemember(input.userMessage) ? 'explicit' : undefined)

  switch (kind) {
    case 'passive':
      return runPassiveNap(input)
    case 'explicit': {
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
    case undefined:
      return { status: 'skipped', reason: 'no_trigger' }
    default: {
      const _exhaustive: never = kind
      return { status: 'skipped', reason: String(_exhaustive) }
    }
  }
}
