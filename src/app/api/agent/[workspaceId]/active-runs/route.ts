import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const maxDuration = 30

/**
 * GET /api/agent/[workspaceId]/active-runs
 *
 * Recent generation runs for a workspace, so a freshly-loaded page can
 * discover a generation that is ALREADY in flight.
 *
 * Why this exists: content generation is driven by the agent chat's SSE
 * stream, and the feed only refetches when that stream emits `done`
 * (`ChatPanel` -> `bumpFeedRefresh`). The stream lives in the page. If the
 * operator reloads mid-run — which a silent ~2-minute wait invites — the
 * stream dies with the old document, and nothing on the new one ever learns
 * the run landed: no feed refresh, no notification, until a second manual
 * reload. `runs` and `content_outputs` are not in the realtime publication
 * (only `credits` is), so polling this route is the recovery path.
 *
 * ─── Why a freshness window, not just status='generating' ───
 *
 * Runs strand. There are live rows sitting at 'generating' for hours: the
 * automation cron (`/api/cron/automation`, maxDuration=120) runs the text
 * pipeline, which inserts the content_output and THEN awaits a 60-120s hero
 * image before flipping the run to 'completed' (`generateContentForRun` in
 * `src/lib/automation/pipeline.ts`). The function is killed mid-hero, leaving
 * a finished content_output beside a run stuck at 'generating' forever.
 * Treating bare status='generating' as "in flight" would pin a permanent
 * spinner on those workspaces. A run that has not settled within RECENT_WINDOW
 * is stranded, not running: the content route caps at maxDuration=120 and the
 * chat route at 300, so anything past this window is never coming back.
 *
 * 200 -> `{ runs: [{ id, status, createdAt }] }` — runs started inside the
 *        window, whatever their status, so the caller can watch a `generating`
 *        row transition to `completed`/`failed`.
 * 401 -> unauthenticated
 * 403 -> not authorized for this workspace / workspace missing or archived
 */

/**
 * How far back to report runs. Generation is ~2 minutes; the hard server
 * ceiling is the chat route's maxDuration=300s. 30 minutes is comfortably
 * past any real run while still excluding the hours-old stranded rows.
 */
const RECENT_WINDOW_MS = 30 * 60 * 1000

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Same predicate as the feed this drives — a watcher that could see a run the
  // feed won't show would be a list-vs-detail disagreement all over again.
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const since = new Date(Date.now() - RECENT_WINDOW_MS).toISOString()

  // Query through the ACTOR's service-role client, not the caller's RLS client.
  // `runs_select_own` is `auth.uid() = publisher_id` with no staff arm, so an
  // RLS read would return [] for a staff member watching a colleague's
  // workspace — the watcher would silently never fire for precisely the
  // cross-staff case the workspace model exists to support. The explicit
  // `client_workspace_id` filter below is the real boundary, and the actor is
  // already authorized for it.
  const { data, error } = await actor.client
    .from('runs')
    .select('id, status, created_at')
    .eq('client_workspace_id', workspaceId)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20)

  if (error) {
    return NextResponse.json(
      { error: 'Failed to load active runs', detail: error.message },
      { status: 500 },
    )
  }

  return NextResponse.json({
    runs: (data ?? []).map((r) => ({
      id: r.id as string,
      status: r.status as string,
      createdAt: r.created_at as string,
    })),
  })
}
