import type { SupabaseClient } from '@supabase/supabase-js'

import { consolidateAfterLearning } from './consolidate'
import { looksLikeExplicitRemember } from './detect'
import {
  distillDreamPreference,
  distillExplicitPreference,
  distillPassivePreference,
} from './distill'
import {
  DREAM_CONVERSATION_HARD_CAP,
  insertDreamedPreference,
  loadChatPreferences,
  loadRecentUserMessageWindow,
  loadWorkspaceConversationsForNap,
  upsertExplicitPreference,
  WORKSPACE_PASSIVE_SCAN_CAP,
} from './store'
import { createServiceClient } from '@/lib/supabase/service'
import type {
  PreferenceNapInput,
  RecordExplicitResult,
  WorkspacePassiveScanKeep,
  WorkspacePassiveScanResult,
  WorkspacePassiveScanThread,
} from './types'

export type PreferenceNapResult =
  | { status: 'skipped'; reason: string; window?: string[] }
  | {
      status: 'recorded' | 'duplicate'
      rule_text: string
      signature: string
      source: 'explicit' | 'dreamed' | 'passive'
    }
  | {
      status: 'preview'
      keep: boolean
      rule_text: string
      signature: string
      drop_reason: string
      source: 'explicit' | 'dreamed' | 'passive'
      window: string[]
    }

export async function recordExplicitPreference(input: {
  client: SupabaseClient
  workspaceId: string
  actorUserId: string
  conversationId: string | null
  candidate: string
}): Promise<RecordExplicitResult> {
  const distilled = await distillExplicitPreference(input.candidate, input.workspaceId)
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
  if (outcome === 'recorded') {
    await consolidateAfterLearning(input.client, {
      workspaceId: input.workspaceId,
      kind: 'explicit',
      added: [{ rule_text: distilled.rule_text, signature: distilled.signature }],
    })
  }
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
  const [messageWindow, existing] = await Promise.all([
    loadRecentUserMessageWindow(client, input.conversationId),
    loadChatPreferences(client, input.workspaceId),
  ])
  const window = messageWindow.map((row) => row.content)
  if (window.length === 0) {
    return { status: 'skipped', reason: 'empty_window' }
  }

  const distilled = await distillPassivePreference(
    window,
    existing.map((pref) => pref.signature),
    input.workspaceId,
  )
  if (input.dryRun) {
    return {
      status: 'preview',
      keep: distilled.keep,
      rule_text: distilled.rule_text,
      signature: distilled.signature,
      drop_reason: distilled.drop_reason,
      source: 'passive',
      window,
    }
  }
  if (!distilled.keep) {
    return { status: 'skipped', reason: distilled.drop_reason || 'dropped', window }
  }

  const outcome = await insertDreamedPreference(client, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    conversationId: input.conversationId,
    ruleText: distilled.rule_text,
    signature: distilled.signature,
    source: 'passive',
    evidenceAt: messageWindow[messageWindow.length - 1]?.createdAt ?? null,
  })
  if (outcome === 'recorded') {
    await consolidateAfterLearning(client, {
      workspaceId: input.workspaceId,
      kind: 'passive',
      added: [{ rule_text: distilled.rule_text, signature: distilled.signature }],
    })
  }
  return {
    status: outcome,
    rule_text: distilled.rule_text,
    signature: distilled.signature,
    source: 'passive',
  }
}

/**
 * Staff Config check: glance every open thread (newest first). Chat-turn nap
 * still uses runPreferenceNap on the current conversation only.
 */
export async function scanWorkspacePassiveNap(input: {
  workspaceId: string
  actorUserId: string
  dryRun?: boolean
  /** Durable dream steps pass one thread so a long desk does not share one step timeout. */
  conversations?: Array<{ id: string; title: string | null }>
  conversationLimit?: number
  /** Dream cron uses the stricter A47-work quality bar. */
  quality?: 'passive' | 'dream'
  /**
   * The overnight dream consolidates once for the whole desk.
   * A per-chat scan must not tidy on its own.
   */
  consolidate?: boolean
}): Promise<WorkspacePassiveScanResult> {
  const client = await createServiceClient()
  const limit = input.conversationLimit ?? WORKSPACE_PASSIVE_SCAN_CAP
  let capped = false
  let conversations: Array<{ id: string; title: string | null }>
  if (input.conversations) {
    conversations = input.conversations.slice(0, limit)
  } else {
    const listed = await loadWorkspaceConversationsForNap(
      client,
      input.workspaceId,
      limit + 1,
    )
    capped = listed.length > limit
    conversations = listed.slice(0, limit)
  }
  const existing = await loadChatPreferences(
    client,
    input.workspaceId,
    input.quality === 'dream' ? DREAM_CONVERSATION_HARD_CAP : undefined,
  )
  const signatures = existing.map((pref) => pref.signature)
  const keeps: WorkspacePassiveScanKeep[] = []
  const recorded: WorkspacePassiveScanKeep[] = []
  const threads: WorkspacePassiveScanThread[] = []
  let empty = 0

  for (const conversation of conversations) {
    const messageWindow = await loadRecentUserMessageWindow(client, conversation.id)
    const window = messageWindow.map((row) => row.content)
    if (window.length === 0) {
      empty += 1
      threads.push({
        conversationId: conversation.id,
        title: conversation.title,
        keep: false,
        rule_text: '',
        signature: '',
        drop_reason: 'empty_window',
      })
      continue
    }

    const distilled =
      input.quality === 'dream'
        ? await distillDreamPreference(window, signatures, input.workspaceId)
        : await distillPassivePreference(window, signatures, input.workspaceId)
    threads.push({
      conversationId: conversation.id,
      title: conversation.title,
      keep: distilled.keep,
      rule_text: distilled.rule_text,
      signature: distilled.signature,
      drop_reason: distilled.drop_reason,
    })
    if (!distilled.keep) continue

    signatures.push(distilled.signature)
    keeps.push({
      conversationId: conversation.id,
      title: conversation.title,
      rule_text: distilled.rule_text,
      signature: distilled.signature,
    })
    if (input.dryRun) continue

    const outcome = await insertDreamedPreference(client, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      conversationId: conversation.id,
      ruleText: distilled.rule_text,
      signature: distilled.signature,
      source: input.quality === 'dream' ? 'dreamed' : 'passive',
      evidenceAt: messageWindow[messageWindow.length - 1]?.createdAt ?? null,
    })
    if (outcome === 'recorded') {
      recorded.push({
        conversationId: conversation.id,
        title: conversation.title,
        rule_text: distilled.rule_text,
        signature: distilled.signature,
      })
    }
  }

  if (!input.dryRun && input.consolidate !== false && recorded.length > 0) {
    await consolidateAfterLearning(client, {
      workspaceId: input.workspaceId,
      kind: input.quality === 'dream' ? 'dream' : 'scan',
      added: recorded.map((row) => ({ rule_text: row.rule_text, signature: row.signature })),
    })
  }

  return {
    status: 'scanned',
    checked: conversations.length,
    empty,
    capped,
    keeps,
    recorded,
    threads,
  }
}

export async function runPreferenceNap(input: PreferenceNapInput): Promise<PreferenceNapResult> {
  const kind =
    input.kind ?? (looksLikeExplicitRemember(input.userMessage) ? 'explicit' : undefined)

  switch (kind) {
    case 'passive':
      return runPassiveNap(input)
    case 'explicit': {
      const client = await createServiceClient()
      if (input.dryRun) {
        const distilled = await distillExplicitPreference(input.userMessage, input.workspaceId)
        return {
          status: 'preview',
          keep: distilled.keep,
          rule_text: distilled.rule_text,
          signature: distilled.signature,
          drop_reason: distilled.drop_reason,
          source: 'explicit',
          window: [input.userMessage],
        }
      }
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
      return {
        status: outcome.status,
        rule_text: outcome.rule_text,
        signature: outcome.signature,
        source: 'explicit',
      }
    }
    case undefined:
      return { status: 'skipped', reason: 'no_trigger' }
    default: {
      const _exhaustive: never = kind
      return { status: 'skipped', reason: String(_exhaustive) }
    }
  }
}
