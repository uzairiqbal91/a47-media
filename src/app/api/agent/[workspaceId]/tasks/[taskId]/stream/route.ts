import { createModelCallToUIChunkTransform } from '@ai-sdk/workflow'
import { createUIMessageStreamResponse } from 'ai'
import { getRun } from 'workflow/api'
import type { Run } from 'workflow/api'

import { stampFinishReason } from '@/lib/agent/durable/ui-stream-finish'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
/**
 * MUST MATCH the chat route's ceiling (`../../../chat/route.ts`, also 300).
 *
 * This is the RECONNECT stream: the panel reattaches here after a navigation, a lost connection, or
 * simply a turn that outlives the original request. Without an explicit value the route took the
 * platform default while its sibling declared 300, so on a long turn the reconnect could end before
 * the turn did — and the client then never receives the finish event.
 *
 * The symptom is not an error. Everything server-side completes correctly: the task settles, the
 * final message is stored with `done: true`, the last step reports `finishReason: 'stop'`. Only the
 * browser is left holding a spinner, and a refresh — which reads the database rather than the
 * stream — shows the article finished all along. Observed on turns of 222s, 251s and 257s.
 *
 * A reconnect that cannot outlast the thing it reconnects to is not a reconnect. If the chat route's
 * ceiling moves, this moves with it.
 */
export const maxDuration = 300

/**
 * How far back to scan for a step seam. 200 chunks is a few seconds of a busy stream and a hard
 * ceiling on the work one reconnect may do before it starts serving bytes.
 */
const STEP_BOUNDARY_LOOKBACK = 200

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function parseStartIndex(request: Request): number | undefined {
  const value = new URL(request.url).searchParams.get('startIndex')
  if (value === null) return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || Math.abs(parsed) > 1_000_000) {
    throw new Error('Invalid startIndex')
  }
  return parsed
}

/**
 * WHY A RESUME MAY NOT START WHERE THE CLIENT ASKED (ENG-423).
 *
 * A workflow stream is a flat list of chunks, but the UI protocol on top of it groups them into
 * PARTS: a `tool-input-start`/`tool-input-available` opens a tool call and a `tool-output-available`
 * closes it, and the same shape covers `text-*` and `reasoning-*`. `WorkflowChatTransport` enforces
 * that grammar by DROPPING any chunk whose opening chunk it never saw.
 *
 * The panel asks to resume at `initialStartIndex: -50` — fifty chunks from the end — so every
 * reconnect on a long turn lands somewhere arbitrary. On prod run 59206d50 (709s, six of six tool
 * calls succeeded) that arbitrary point fell BETWEEN `generate_full_pipeline`'s input and its
 * output, six and a half minutes apart. The output was dropped as an orphan, the part never
 * settled, and `settleRunningToolParts(…, 'all-failed')` stamped a completed step
 * "This step stopped before it finished." The article was fine the whole time.
 *
 * `start-step` is the seam: no UI part is ever open across one. So walk back to the most recent one
 * and start there. Chunks between the seam and where the client asked are replayed, which is safe —
 * the SDK reduces text parts by id and tool parts by `toolCallId`, so a replayed chunk updates the
 * part it already built rather than adding a second one.
 *
 * Finding no seam inside the lookback leaves the cursor at the window's start, i.e. it rewinds
 * further than asked. That direction is deliberate: over-rewinding replays, under-rewinding orphans.
 */
async function rewindToStepBoundary(
  run: Run<unknown>,
  requested: number,
  tailIndex: number,
): Promise<number> {
  const absolute = requested < 0
    ? Math.max(0, tailIndex + 1 + requested)
    : requested
  if (absolute <= 0) return 0

  const from = Math.max(0, absolute - STEP_BOUNDARY_LOOKBACK)
  const reader = run.getReadable<{ type?: string }>({ startIndex: from }).getReader()
  let index = from
  let boundary = from
  try {
    // Bounded by `absolute`, which is never past the tail, so every chunk this awaits has already
    // been written. It cannot block on a live run that is between steps.
    while (index < absolute) {
      const { value, done } = await reader.read()
      if (done) break
      if (value?.type === 'start-step') boundary = index
      index += 1
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return boundary
}

/**
 * The tail index the CLIENT needs, which is not always the real one.
 *
 * `WorkflowChatTransport` resolves a negative `startIndex` with
 * `chunkIndex = max(0, tailIndex + 1 + startIndex)` and then counts every chunk it receives to know
 * where to re-ask on its next hop. Report the true tail after rewinding and that counter starts
 * ahead of the stream it is actually reading: the next hop asks for a position past what it has,
 * skips the difference, and manufactures exactly the orphans this rewind exists to prevent.
 *
 * So report the tail that makes the client's own formula land on the cursor we chose. It is only
 * ever LOWER than the real tail (the rewind only moves backwards), never a claim that more of the
 * stream exists than does — and this header has no other consumer.
 */
function reportedTailIndex(
  requested: number | undefined,
  resolved: number | undefined,
  tailIndex: number,
): number {
  if (requested === undefined || requested >= 0 || resolved === undefined) return tailIndex
  return resolved - 1 - requested
}

/**
 * DROP THE STEP MARKERS A RESUMED STREAM RE-ANNOUNCES (ENG-423).
 *
 * `createModelCallToUIChunkTransform()` is written for a FRESH stream: its `start` callback always
 * enqueues `start` then `start-step` before a single real chunk flows. On this route — which is only
 * ever a resume — both are a lie, and the second one is expensive.
 *
 * `start` is harmless on its own: the reducer only reads `messageId`/`messageMetadata` off it, and
 * the assistant message is built by `createStreamingUIMessageState` whether or not one ever arrives.
 *
 * `start-step` is the duplicate-card bug. It pushes a `step-start` PART, and the reducer's
 * `updateToolPart` looks for an existing tool part ONLY inside `getCurrentStepParts()` — the parts
 * after the last `step-start`. A fresh marker therefore empties the window it searches, so a
 * replayed `tool-input-available` finds nothing and PUSHES A SECOND COPY of a tool call the message
 * already holds. That is why prod run 59206d50 drew "Creating the content" four times for one
 * `generate_full_pipeline` call: it was the only call alive across stream windows, and every window
 * re-announced a step it was already inside.
 *
 * The seam rewind above makes this worse before it makes it better — it deliberately restarts AT a
 * real `start-step`, which the client has already rendered. So drop the whole leading run of
 * markers, injected and replayed alike, up to the first chunk carrying content. Genuine step breaks
 * later in the window arrive after content and are preserved.
 *
 * Safe when the client has NO open message (a resume straight after a page refresh): the reducer
 * creates the message regardless, and the only loss is a step break the message never had.
 *
 * `tool-output-available` was never the problem and needs no help here — its `getToolInvocation`
 * falls back to scanning every part in the message, not just the current step's.
 */
function stripResumedStepMarkers<T extends { type?: string }>(): TransformStream<T, T> {
  let seenContent = false
  return new TransformStream<T, T>({
    transform(chunk, controller) {
      if (!seenContent && (chunk?.type === 'start' || chunk?.type === 'start-step')) return
      seenContent = true
      controller.enqueue(chunk)
    },
  })
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; taskId: string }> },
) {
  const { workspaceId, taskId } = await params
  if (!isUuid(taskId)) return Response.json({ error: 'Invalid task id' }, { status: 400 })

  let startIndex: number | undefined
  try {
    startIndex = parseStartIndex(request)
  } catch {
    return Response.json({ error: 'Invalid startIndex' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const service = await createServiceClient()
  const { data: task, error } = await service
    .from('agent_tasks')
    .select('id, conversation_id, external_run_id')
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) return Response.json({ error: 'Task lookup failed' }, { status: 500 })
  if (!task) return Response.json({ error: 'Task not found' }, { status: 404 })
  if (!task.external_run_id) {
    return Response.json({ error: 'Task workflow has not started' }, { status: 409 })
  }

  const run = getRun(task.external_run_id)
  // Read the tail from its own handle. Binding it to the stream we return made one decision look
  // like two: where the stream starts is now chosen below, after the seam scan.
  const tailIndex = await run.getReadable().getTailIndex()
  const resolved = startIndex === undefined
    ? undefined
    : await rewindToStepBoundary(run, startIndex, tailIndex)

  const served = run
    .getReadable({ startIndex: resolved })
    .pipeThrough(createModelCallToUIChunkTransform())
    // ENG-424: the transform closes with a bare `finish`, which the panel reads as "cut off".
    .pipeThrough(stampFinishReason())

  return createUIMessageStreamResponse({
    // Only a real resume re-announces a step it is already inside. Served from the very top, those
    // leading markers ARE the message's opening and must survive.
    stream: startIndex === undefined ? served : served.pipeThrough(stripResumedStepMarkers()),
    headers: {
      'x-workflow-run-id': task.id,
      'x-a47-agent-task-id': task.id,
      'x-a47-task-id': task.id,
      'x-workflow-stream-tail-index': String(reportedTailIndex(startIndex, resolved, tailIndex)),
      ...(task.conversation_id ? { 'x-a47-conversation-id': task.conversation_id } : {}),
    },
  })
}
