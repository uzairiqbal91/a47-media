import { z } from 'zod'

import { finishPreferenceDream } from '@/lib/chat-preferences/dream-state'
import { scanWorkspacePassiveNap } from '@/lib/chat-preferences/run-nap'
import { DREAM_CONVERSATION_HARD_CAP, loadWorkspaceConversationsForNap } from '@/lib/chat-preferences/store'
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

async function dreamConversationFromStep(input: {
  workspaceId: string
  actorUserId: string
  conversation: { id: string; title: string | null }
}): Promise<{ recorded: number; empty: number; error?: string }> {
  'use step'
  const conversation = conversationSchema.parse(input.conversation)
  try {
    const scan = await scanWorkspacePassiveNap({
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      dryRun: false,
      conversations: [conversation],
      quality: 'dream',
    })
    return { recorded: scan.keeps.length, empty: scan.empty }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'dream failed'
    console.error(
      `[preference-dream] workspace ${input.workspaceId} conversation ${conversation.id}:`,
      message,
    )
    return { recorded: 0, empty: 0, error: message }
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
  const listed = await listDreamConversationsFromStep(parsed.workspaceId)
  let recorded = 0
  let empty = 0
  let errors = 0
  for (const conversation of listed.conversations) {
    const outcome = await dreamConversationFromStep({
      workspaceId: parsed.workspaceId,
      actorUserId: parsed.actorUserId,
      conversation,
    })
    recorded += outcome.recorded
    empty += outcome.empty
    if (outcome.error) errors += 1
  }
  await recordPreferenceDreamFromStep({
    workspaceId: parsed.workspaceId,
    inputHash: parsed.inputHash,
    status: errors === 0 ? 'dreamed' : 'failed',
  })
  return {
    workspaceId: parsed.workspaceId,
    checked: listed.conversations.length,
    recorded,
    empty,
    capped: listed.capped,
    errors,
  }
}

async function recordPreferenceDreamFromStep(input: {
  workspaceId: string
  inputHash: string
  status: 'dreamed' | 'failed'
}): Promise<void> {
  'use step'
  const client = await createServiceClient()
  await finishPreferenceDream(client, input)
}
