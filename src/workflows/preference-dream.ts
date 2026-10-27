import { z } from 'zod'

import { consolidateAfterLearning } from '@/lib/chat-preferences/consolidate'
import {
  finishPreferenceDream,
  loadPreferenceDreamChatMemory,
  preferenceWindowHash,
  samePreferenceWindow,
} from '@/lib/chat-preferences/dream-state'
import { scanWorkspacePassiveNap } from '@/lib/chat-preferences/run-nap'
import {
  DREAM_CONVERSATION_HARD_CAP,
  loadRecentUserMessageWindow,
  loadWorkspaceConversationsForNap,
} from '@/lib/chat-preferences/store'
import { createServiceClient } from '@/lib/supabase/service'

const preferenceDreamInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
  inputHash: z.string().regex(/^[a-f0-9]{32}$/),
})

const conversationSchema = z.strictObject({
  id: z.string().uuid(),
  title: z.string().nullable(),
})

export type PreferenceDreamWorkflowInput = z.infer<typeof preferenceDreamInputSchema>

export interface PreferenceDreamWorkflowResult {
  workspaceId: string
  checked: number
  recorded: number
  empty: number
  capped: boolean
  errors: number
  /** Chats whose message window matched the last dream, so this run did not call the model. */
  skippedUnchanged: number
}

async function listDreamConversationsFromStep(workspaceId: string): Promise<{
  conversations: Array<{ id: string; title: string | null }>
  capped: boolean
}> {
  'use step'
  const client = await createServiceClient()
  const listed = await loadWorkspaceConversationsForNap(
    client,
    workspaceId,
    DREAM_CONVERSATION_HARD_CAP + 1,
  )
  return {
    conversations: listed.slice(0, DREAM_CONVERSATION_HARD_CAP),
    capped: listed.length > DREAM_CONVERSATION_HARD_CAP,
  }
}

async function loadDreamChatMemoryFromStep(workspaceId: string): Promise<{
  hashes: Record<string, string>
  persist: boolean
}> {
  'use step'
  const client = await createServiceClient()
  return loadPreferenceDreamChatMemory(client, workspaceId)
}

async function dreamConversationFromStep(input: {
  workspaceId: string
  actorUserId: string
  conversation: { id: string; title: string | null }
  storedHash: string | null
}): Promise<{
  recorded: number
  empty: number
  hash: string | null
  added: Array<{ rule_text: string; signature: string }>
  skipped?: boolean
  error?: string
}> {
  'use step'
  const conversation = conversationSchema.parse(input.conversation)
  const storedHash =
    input.storedHash && /^[a-f0-9]{32}$/.test(input.storedHash) ? input.storedHash : null
  try {
    const client = await createServiceClient()
    const window = await loadRecentUserMessageWindow(client, conversation.id)
    if (window.length === 0) return { recorded: 0, empty: 1, hash: null, added: [] }
    const hash = preferenceWindowHash(window.map((row) => row.id))
    if (samePreferenceWindow(storedHash, hash)) {
      return { recorded: 0, empty: 0, hash, skipped: true, added: [] }
    }
    const scan = await scanWorkspacePassiveNap({
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      dryRun: false,
      conversations: [conversation],
      quality: 'dream',
      consolidate: false,
    })
    return {
      recorded: scan.recorded.length,
      empty: scan.empty,
      hash,
      added: scan.recorded.map((row) => ({ rule_text: row.rule_text, signature: row.signature })),
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'dream failed'
    console.error(
      `[preference-dream] workspace ${input.workspaceId} conversation ${conversation.id}:`,
      message,
    )
    return { recorded: 0, empty: 0, hash: null, error: message, added: [] }
  }
}

/**
 * One durable pipeline per live desk. Cron only `start()`s this (returns
 * immediately). Each open chat is its own step so one long thread cannot
 * kill the rest of this desk. Remember / you-asked writes are not on this path.
 */
export async function preferenceDreamWorkflow(
  input: PreferenceDreamWorkflowInput,
): Promise<PreferenceDreamWorkflowResult> {
  'use workflow'
  const parsed = preferenceDreamInputSchema.parse(input)
  const [listed, memory] = await Promise.all([
    listDreamConversationsFromStep(parsed.workspaceId),
    loadDreamChatMemoryFromStep(parsed.workspaceId),
  ])
  const hashes = { ...memory.hashes }
  let recorded = 0
  let empty = 0
  let errors = 0
  let skippedUnchanged = 0
  const added: Array<{ rule_text: string; signature: string }> = []
  for (const conversation of listed.conversations) {
    const outcome = await dreamConversationFromStep({
      workspaceId: parsed.workspaceId,
      actorUserId: parsed.actorUserId,
      conversation,
      storedHash: memory.hashes[conversation.id] ?? null,
    })
    recorded += outcome.recorded
    empty += outcome.empty
    added.push(...(outcome.added ?? []))
    if (outcome.skipped) skippedUnchanged += 1
    if (outcome.hash) hashes[conversation.id] = outcome.hash
    if (outcome.error) errors += 1
  }
  await consolidatePreferenceDreamFromStep({
    workspaceId: parsed.workspaceId,
    added,
  })
  await recordPreferenceDreamFromStep({
    workspaceId: parsed.workspaceId,
    inputHash: parsed.inputHash,
    status: errors === 0 ? 'dreamed' : 'failed',
    chatHashes: memory.persist ? hashes : null,
  })
  return {
    workspaceId: parsed.workspaceId,
    checked: listed.conversations.length,
    recorded,
    empty,
    capped: listed.capped,
    errors,
    skippedUnchanged,
  }
}

async function consolidatePreferenceDreamFromStep(input: {
  workspaceId: string
  added: Array<{ rule_text: string; signature: string }>
}): Promise<void> {
  'use step'
  const client = await createServiceClient()
  await consolidateAfterLearning(client, {
    workspaceId: input.workspaceId,
    kind: 'dream',
    added: input.added,
  })
}

async function recordPreferenceDreamFromStep(input: {
  workspaceId: string
  inputHash: string
  status: 'dreamed' | 'failed'
  chatHashes: Record<string, string> | null
}): Promise<void> {
  'use step'
  const client = await createServiceClient()
  await finishPreferenceDream(client, input)
}
