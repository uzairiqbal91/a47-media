import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING } from '@/lib/content/graphics-queue-status'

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
 * reload. `runs` is not in the realtime publication (ENG-619: feed live-bumps
 * use `content_output_feed_signals`; `credits` / `notifications` remain
 * published). Polling this route is the recovery path for a reload mid-run.
 * ENG-622 slowed the client poll to 15s.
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
 * 200 -> `{ runs: [{ id, status, createdAt, conversationId }] }` — runs started
 *        inside the window, whatever their status, so the caller can watch a
 *        `generating` row transition to `completed`/`failed`, PLUS any run
 *        parked in a graphics-queue status (`awaiting_image` / `rendering`)
 *        regardless of age (ENG-179 — see the query below for why the window
 *        alone stopped describing "might still be active").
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
  // ENG-179: the recent window, PLUS the queued graphics, as two queries rather than one.
  //
  // The freshness window is a PROXY for "this run might still be active", and the graphics queue
  // broke the thing it stood for. A retried graphic keeps its original `created_at` — hours old the
  // moment it is re-enqueued — and a backlog drains at one render per minute, so a perfectly healthy
  // queued graphic can be far outside the window. Filtered out, it is invisible to the feed's poll,
  // which then never notices the picture landing and never refetches: the card sits on "Image queued
  // — it will appear here when it is rendered" forever, the precise promise that poll exists to keep.
  //
  // Two queries, not one `.or(...)`, because the queue rows are exactly the OLDEST rows the union
  // could contain: under one `created_at desc` page they lose the `limit` to fresher settled runs and
  // get truncated away — the widening would have been silently undone by the ordering. Separate
  // budgets mean neither arm can crowd out the other. It also retires a hand-built PostgREST filter
  // string on a route with no test.
  const [recent, queued] = await Promise.all([
    actor.client
      .from('runs')
      .select('id, status, created_at, conversation_id')
      .eq('client_workspace_id', workspaceId)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(20),
    // Self-limiting, so a small budget is honest: `rendering` holds at most one run per tick and the
    // stranded-render sweep terminates it, and `awaiting_image` drains continuously.
    actor.client
      .from('runs')
      .select('id, status, created_at, conversation_id')
      .eq('client_workspace_id', workspaceId)
      .in('status', [RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING])
      .order('created_at', { ascending: false })
      .limit(20),
  ])

  const error = recent.error ?? queued.error
  // Deduped on id: a graphic queued in the last 30 minutes satisfies BOTH queries, and the feed
  // counts the rows it is given — a duplicate would read as two pieces in flight.
  const byId = new Map<string, Record<string, unknown>>()
  for (const r of [...(recent.data ?? []), ...(queued.data ?? [])]) {
    byId.set(r.id as string, r as Record<string, unknown>)
  }
  const data = Array.from(byId.values())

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
      // ENG-179 KTD6: which chat asked for this run, so the chat-scoped feed can derive its in-flight
      // state from the SERVER (surviving a reload that kills the SSE stream) without widening back to
      // workspace scope. ENG-117 R5 scoped that feed deliberately — a generation in chat A used to
      // paint a placeholder into chat B and suppress B's empty state — so the fix is filtering here,
      // not dropping the scope. Null for an automation/cron run, which belongs to no conversation.
      conversationId: (r.conversation_id as string | null) ?? null,
    })),
  })
}
