import { NextRequest, NextResponse } from 'next/server'
import { resolveChatPreferenceActor } from '@/lib/chat-preferences/actor'
import { loadLatestPreferenceLearningRun } from '@/lib/chat-preferences/consolidate'
import { buildHabitReviewCard, type RunDiffDrop, type RunDiffHabit, type RunDiffMerge } from '@/lib/chat-preferences/review'
import { applyUnansweredHabitReview, listLearnedHabits } from '@/lib/chat-preferences/store'

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * GET /api/clients/[workspaceId]/chat-preferences
 *
 * Any desk user (owner, staff, or allowlisted coworker). Rows are filtered to
 * this workspace id after `resolveWorkspaceActor`. Writes use the service
 * client; authenticated RLS on the table is still staff SELECT only.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const actor = await resolveChatPreferenceActor(workspaceId)
  if (!actor.ok) return actor.response

  try {
    const now = new Date()
    try {
      await applyUnansweredHabitReview(actor.session.client, actor.session.workspaceId, now)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to apply the review default'
      console.error('[chat-preferences] review default error:', message)
    }
    const preferences = await listLearnedHabits(actor.session.client, actor.session.workspaceId)
    let last_run: {
      kind: string
      created_at: string
      added: RunDiffHabit[]
      merged: RunDiffMerge[]
      dropped: RunDiffDrop[]
      added_count: number
      merged_count: number
      dropped_count: number
    } | null = null
    let review_card: { run_id: string; habits: typeof preferences } | null = null
    try {
      let latest = await loadLatestPreferenceLearningRun(
        actor.session.client,
        actor.session.workspaceId,
      )
      if (latest) {
        last_run = {
          kind: latest.kind,
          created_at: latest.created_at,
          added: latest.added,
          merged: latest.merged,
          dropped: latest.dropped,
          added_count: latest.added_count,
          merged_count: latest.merged_count,
          dropped_count: latest.dropped_count,
        }
      }
      const latestLearned = latest ? latest.added.length > 0 || latest.added_count > 0 : false
      if (latest && !latestLearned) {
        latest = await loadLatestPreferenceLearningRun(
          actor.session.client,
          actor.session.workspaceId,
          { addedOnly: true },
        )
      }
      review_card = buildHabitReviewCard({
        run: latest,
        habits: preferences,
        now: now.toISOString(),
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load the last learning run'
      console.error('[chat-preferences] last run error:', message)
    }
    return NextResponse.json({ preferences, last_run, review_card })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load preferences'
    const missingTable = /workspace_chat_preferences/i.test(message) || /42P01/.test(message)
    console.error('[chat-preferences] list error:', message)
    return NextResponse.json(
      {
        error: missingTable
          ? 'Chat preferences table is missing. Apply supabase/migrations/20260817_workspace_chat_preferences.sql'
          : 'Failed to load preferences',
      },
      { status: 500 },
    )
  }
}
