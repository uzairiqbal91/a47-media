import { z } from 'zod'

import { scanWorkspacePassiveNap } from '@/lib/chat-preferences/run-nap'
import { loadOpenWorkspaceConversations } from '@/lib/chat-preferences/store'
import { createServiceClient } from '@/lib/supabase/service'

const preferenceDreamInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  actorUserId: z.string().uuid(),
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

const conversationSchema = z.strictObject({
  id: z.string().uuid(),
  title: z.string().nullable(),
})

async function listDreamConversationsFromStep(workspaceId: string): Promise<{
  conversations: Array<{ id: string; title: string | null }>
  capped: boolean
}> {
  'use step'
  const client = await createServiceClient()
  return loadOpenWorkspaceConversations(client, workspaceId)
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
      conversations: [{ id: conversation.id, title: conversation.title }],
      quality: 'dream',
    })
    return {
      recorded: scan.keeps.length,
      empty: scan.empty,
    }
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
 * One durable pipeline per live desk. The 4-hour cron only starts this;
 * every open thread on this workspace runs here, not on a shared timer.
 *
 * New because: overnight dream used one Vercel invocation for every desk in
 * a slot; a slow desk could starve the rest. Chat already uses this
 * start-a-workflow shape (`preferenceNapWorkflow`).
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
  return {
    workspaceId: parsed.workspaceId,
    checked: listed.conversations.length,
    recorded,
    empty,
    capped: listed.capped,
    errors,
  }
}
