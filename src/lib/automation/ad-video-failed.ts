import type { SupabaseClient } from '@supabase/supabase-js'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { reverseA47AdAutomationUsage } from '@/lib/usage/workspace-billing'

/**
 * ENG-2217: the bell and the A47 ledger reversal for an ad automation whose video
 * just moved processing → failed. Called only by the handler that won that update.
 * Does not refund. A second call does not write a second bell or reverse twice.
 */
export function adFailurePlainLine(errorMessage: string | null | undefined): string {
  return categorizeVideoError(errorMessage).label
}

export function adFailureBellMessage(errorMessage: string | null | undefined): string {
  const plain = adFailurePlainLine(errorMessage)
  const sentence = /[.!?]$/.test(plain) ? plain : `${plain}.`
  return `${sentence} The usage was returned. Nothing was posted.`
}

/** The plain reason when this generation failed, or null when it is still running or finished. */
export async function failedAdGenerationNote(
  client: SupabaseClient,
  generationId: string | null,
): Promise<string | null> {
  if (!generationId) return null
  const { data, error } = await client
    .from('ai_video_generations')
    .select('status, error_message')
    .eq('id', generationId)
    .maybeSingle()
  if (error || !data || data.status !== 'failed') return null
  return adFailurePlainLine(typeof data.error_message === 'string' ? data.error_message : null)
}

type AutomationHit = {
  id: string
  publisher_id: string
  client_workspace_id: string | null
}

export async function noteAdAutomationVideoFailed(
  client: SupabaseClient,
  input: { generationId: string; errorMessage: string },
): Promise<void> {
  try {
    const plain = adFailurePlainLine(input.errorMessage)
    const { data, error } = await client
      .from('automations')
      .select('id, publisher_id, client_workspace_id')
      .eq('last_result_id', input.generationId)
    if (error) {
      console.error('[automation] ad failure lookup failed', error.message)
      return
    }
    const automations = (data ?? []) as AutomationHit[]
    if (automations.length === 0) return

    for (const automation of automations) {
      if (automation.client_workspace_id) {
        await reverseA47AdAutomationUsage(client, {
          workspaceId: automation.client_workspace_id,
          generationId: input.generationId,
        })
      }
      const { error: noteError } = await client
        .from('automations')
        .update({ last_run_note: plain })
        .eq('id', automation.id)
        .eq('last_result_id', input.generationId)
      if (noteError) console.error('[automation] ad failure note was not saved', automation.id, noteError.message)

      const { data: existing, error: readError } = await client
        .from('notifications')
        .select('id')
        .eq('related_automation_id', automation.id)
        .eq('type', 'automation_failed')
        .contains('preview_data', { generationId: input.generationId })
        .limit(1)
      if (readError) {
        console.error('[automation] ad failure bell lookup failed', readError.message)
        continue
      }
      if ((existing ?? []).length > 0) continue

      const href = automation.client_workspace_id
        ? `/w/${automation.client_workspace_id}/automations?automation=${encodeURIComponent(automation.id)}`
        : null
      const { error: insertError } = await client.from('notifications').insert({
        publisher_id: automation.publisher_id,
        type: 'automation_failed',
        title: 'Ad failed',
        message: adFailureBellMessage(input.errorMessage),
        related_automation_id: automation.id,
        preview_data: {
          generationId: input.generationId,
          ...(href ? { href } : {}),
        },
      })
      if (insertError && insertError.code !== '23505') {
        console.error('[automation] ad failure bell failed', insertError.message)
      }
    }
  } catch (error) {
    console.error('[automation] ad failure note threw', error instanceof Error ? error.message : 'unknown')
  }
}
