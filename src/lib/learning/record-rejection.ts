import type { SupabaseClient } from '@supabase/supabase-js'
import { recordPlatformLearningSignal } from '@/lib/platform-learning'
import { contentOutputSnippet } from './content-snippet'
import { distillRejectionToRule, insertProposedRuleIfNew } from './propose-rule'

export interface RecordRejectionParams {
  client: SupabaseClient
  workspaceId: string
  contentOutputId: string
  createdBy: string
  rejectionReason: string
  content: unknown
}

/**
 * On content rejection: distill feedback → insert proposed rule (best-effort).
 * Never throws — review action must succeed even if learning fails.
 */
export async function recordRejectionLearning(params: RecordRejectionParams): Promise<void> {
  const { client, workspaceId, contentOutputId, createdBy, rejectionReason, content } = params

  const reason = rejectionReason.trim()
  if (!reason) return

  try {
    const proposed = await distillRejectionToRule({
      reason,
      content_snippet: contentOutputSnippet(content),
    })

    await insertProposedRuleIfNew(client, {
      workspaceId,
      contentOutputId,
      originReason: reason,
      createdBy,
      proposed,
    })

    try {
      await recordPlatformLearningSignal({
        signalType: 'content_rejection',
        failureSignature: proposed.failure_signature,
        sourceWorkspaceId: workspaceId,
        contentOutputId,
      })
    } catch (err) {
      console.error(
        '[platform-learning/capture-rejection] write failed:',
        err instanceof Error ? err.message : err,
      )
    }
  } catch (err) {
    console.error(
      '[learning/record-rejection] unexpected error:',
      err instanceof Error ? err.message : err,
    )
  }
}
