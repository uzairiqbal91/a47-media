import { toUIMessageChunk } from '@ai-sdk/workflow'
import { createUIMessageStreamResponse, type UIMessageChunk } from 'ai'
import { getRun, type Run } from 'workflow/api'

import { createServiceClient } from '@/lib/supabase/service'

import { isTerminalAgentTaskStatus, type AgentTaskStatus } from './contracts'
import { stampFinishReason } from './ui-stream-finish'

/**
 * How far back to scan for a step seam. 200 chunks is a few seconds of a busy stream and a hard
 * ceiling on the work one reconnect may do before it starts serving bytes.
 */
const STEP_BOUNDARY_LOOKBACK = 200

export function parseStartIndex(request: Request): number | undefined {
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
 * and start there. Chunks between the seam and where the client asked are replayed. Tool chunks are
 * safe — the SDK reduces tool parts by `toolCallId`. Text is NOT reduced by id in `ai` 7 (a replayed
 * `text-start` pushes a second part), so a replay that reaches back over text can repeat it. That is
 * why ENG-1016 keeps a long turn inside ONE response instead of leaning on reconnects.
 *
 * Finding no seam inside the lookback leaves the cursor at the window's start, i.e. it rewinds
 * further than asked. That direction is deliberate: over-rewinding replays, under-rewinding orphans.
 */
async function rewindToStepBoundary(
  run: Run<unknown>,
  requested: number,
  tailIndex: number,
): Promise<number> {
  // ENG-1016 — clamped to what exists. A client counter can run past the tail (it counts UI chunks,
  // the stream counts model parts), and an unclamped scan then waits on chunks nobody has written.
  const absolute = Math.min(
    requested < 0 ? Math.max(0, tailIndex + 1 + requested) : requested,
    tailIndex + 1,
  )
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


/**
 * ENG-1016 — how long one response keeps re-opening the workflow read.
 *
 * Every route that serves this stream declares `maxDuration = 800` (raised from 300 in ENG-1016, so
 * a five-minute carousel turn is served by ONE response). A response still open at the ceiling is
 * killed, which reaches the browser as a network error. Ending cleanly a little before that,
 * WITHOUT a `finish`, makes `WorkflowChatTransport` ask the reconnect route for the rest. If those
 * routes' ceiling moves, this moves with it.
 */
export const STREAM_WINDOW_MS = 770_000

/** Pause before re-opening a read the workflow server ended early. */
const REOPEN_DELAY_MS = 1_000
/** A read that ends EMPTY this fast is not the ~120 s cut; back off instead of spinning. */
const QUICK_EMPTY_READ_MS = 5_000
const MAX_REOPEN_DELAY_MS = 30_000

/** The `{ type: 'finish' }` model part `@ai-sdk/workflow` writes right before it closes the stream. */
function isFinishPart(part: unknown): boolean {
  return typeof part === 'object' && part !== null && (part as { type?: unknown }).type === 'finish'
}

/**
 * ENG-1016 — is the turn still producing output BY ITSELF, so an early end of the read is a cut
 * rather than the end of what there is to say?
 *
 * `running`, `queued`, `dispatching`, and a `waiting` on an EXTERNAL job (a submitted media effect,
 * or ENG-1001's line for a compute slot) all carry on without anyone acting. A turn parked on a
 * person (`user_input`, `approval`) does not: its stream stays open with nothing coming, and the
 * panel finds its card through the `finish` + active-task read, exactly as before. Terminal,
 * `cancelling` and `needs_reconciliation` are not live either. Anything unreadable answers "not
 * live", which is the old behaviour: a read that ends says `finish`.
 */
export async function turnIsStillWorking(taskId: string): Promise<boolean> {
  try {
    const service = await createServiceClient()
    const { data, error } = await service
      .from('agent_tasks')
      .select('status, status_reason')
      .eq('id', taskId)
      .maybeSingle()
    if (error || !data) return false
    const status = data.status as AgentTaskStatus
    if (isTerminalAgentTaskStatus(status)) return false
    if (status === 'waiting') return data.status_reason === 'external_job'
    return status === 'running' || status === 'queued' || status === 'dispatching'
  } catch {
    return false
  }
}

/**
 * The workflow run itself has ended. A row can say `running` after its run died (the reaper settles
 * it later); without this, a closed stream would be re-opened until the window ran out, and the
 * transport would come straight back for more.
 */
async function runHasEnded(run: Run<unknown>): Promise<boolean> {
  try {
    const status = await run.status
    return status === 'completed' || status === 'failed' || status === 'cancelled'
  } catch {
    return false
  }
}

/** Marks a response that ended because of the window, not because the turn did. */
export const STREAM_CUT = Symbol('a47-stream-cut')
type Cut = typeof STREAM_CUT

/**
 * ENG-1016 — READ THE RUN'S STREAM ACROSS THE WORKFLOW SERVER ENDING A READ EARLY.
 *
 * Measured on staging (tasks a9c77860 and 5d5b1d70, 2026-10-02): a read of a live run ENDS CLEANLY
 * about 120 s after it opens — the carousel's `generate_full_pipeline` call is four silent minutes.
 * `@workflow/core` re-opens a read only when it ERRORS, and never one opened at a negative
 * `startIndex`, so that end looked exactly like the end of the turn. The pipeline then closed with
 * `finish`, the panel took the turn as over (badge back to "Online", poll stopped), and the answer
 * only appeared after a reload.
 *
 * So the end of a read ends the response only when it is real:
 *   - the last part read was the SDK's own closing `finish` (`closeStream` writes it, then closes),
 *   - or the turn is no longer working by itself (`isLive`: task row and run).
 * Otherwise the read is re-opened at the next ABSOLUTE index — counted here, one per part — so
 * nothing is replayed or skipped. At the window's end the response closes with `STREAM_CUT`, which
 * tells `toUIChunks` not to say `finish`, and the transport re-attaches through the reconnect route.
 */
export function readAcrossCuts<T>(input: {
  open: (startIndex: number) => ReadableStream<T>
  startIndex: number
  isLive: () => Promise<boolean>
  deadlineAt: number
  reopenDelayMs?: number
}): ReadableStream<T | Cut> {
  const baseDelay = input.reopenDelayMs ?? REOPEN_DELAY_MS
  let next = input.startIndex
  let lastWasFinish = false
  let reader: ReadableStreamDefaultReader<T> | undefined
  let openedAt = 0
  let partsThisRead = 0
  let quickEmptyReads = 0
  let cancelled = false

  const release = async () => {
    const current = reader
    reader = undefined
    await current?.cancel().catch(() => {})
  }
  const wait = (ms: number) => new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, Math.min(ms, input.deadlineAt - Date.now())))
  })

  return new ReadableStream<T | Cut>({
    async pull(controller) {
      for (;;) {
        if (cancelled) return
        if (Date.now() >= input.deadlineAt) {
          await release()
          controller.enqueue(STREAM_CUT)
          controller.close()
          return
        }
        if (!reader) {
          reader = input.open(next).getReader()
          openedAt = Date.now()
          partsThisRead = 0
        }
        const read = reader.read()
        // If the deadline wins, this read settles after `release()` cancels it; nobody awaits it.
        read.catch(() => {})
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<'deadline'>((resolve) => {
          timer = setTimeout(() => resolve('deadline'), Math.max(0, input.deadlineAt - Date.now()))
        })
        let result: ReadableStreamReadResult<T> | 'deadline'
        try {
          result = await Promise.race([read, deadline])
        } finally {
          clearTimeout(timer)
        }
        if (cancelled) return
        if (result === 'deadline') {
          await release()
          controller.enqueue(STREAM_CUT)
          controller.close()
          return
        }
        if (!result.done) {
          next += 1
          partsThisRead += 1
          lastWasFinish = isFinishPart(result.value)
          controller.enqueue(result.value)
          return
        }
        reader = undefined
        if (lastWasFinish || !(await input.isLive())) {
          if (!cancelled) controller.close()
          return
        }
        if (cancelled) return
        const quickEmpty = partsThisRead === 0 && Date.now() - openedAt < QUICK_EMPTY_READ_MS
        quickEmptyReads = quickEmpty ? quickEmptyReads + 1 : 0
        await wait(Math.min(baseDelay * 2 ** quickEmptyReads, MAX_REOPEN_DELAY_MS))
      }
    },
    async cancel() {
      cancelled = true
      await release()
    },
  })
}


/**
 * `createModelCallToUIChunkTransform()` with one difference: after `STREAM_CUT` it does not close
 * with `finish-step`/`finish`, because the turn has not finished — that pair is exactly what told
 * the panel it had (ENG-1016). Otherwise the vendor transform: the same opening pair and the same
 * per-part mapping through the exported `toUIMessageChunk`.
 */
function toUIChunks<T>(): TransformStream<T | Cut, UIMessageChunk> {
  let cut = false
  return new TransformStream<T | Cut, UIMessageChunk>({
    start(controller) {
      controller.enqueue({ type: 'start' })
      controller.enqueue({ type: 'start-step' })
    },
    transform(part, controller) {
      if (part === STREAM_CUT) {
        cut = true
        return
      }
      const chunk = toUIMessageChunk(part as Parameters<typeof toUIMessageChunk>[0])
      if (chunk) controller.enqueue(chunk)
    },
    flush(controller) {
      if (cut) return
      controller.enqueue({ type: 'finish-step' })
      controller.enqueue({ type: 'finish' })
    },
  })
}

/** The initial route reads from this many chunks before the tail. */
const INITIAL_TAIL_WINDOW = 50

type StreamInput = {
  runId: string
  taskId: string
  conversationId?: string | null
  headers?: Record<string, string>
  /** Test seams; production reads the task row and run, and uses the module's timings. */
  isLive?: () => Promise<boolean>
  windowMs?: number
  reopenDelayMs?: number
} & ({ mode: 'initial'; created: boolean } | { mode: 'resume'; startIndex?: number })

export async function createDurableUIStreamResponse(input: StreamInput): Promise<Response> {
  const run = getRun(input.runId)
  const headers = {
    ...input.headers,
    'x-workflow-run-id': input.taskId,
    'x-a47-agent-task-id': input.taskId,
    'x-a47-task-id': input.taskId,
    ...(input.conversationId ? { 'x-a47-conversation-id': input.conversationId } : {}),
  }
  const deadlineAt = Date.now() + (input.windowMs ?? STREAM_WINDOW_MS)
  const isLive = input.isLive
    ?? (async () => (await turnIsStillWorking(input.taskId)) && !(await runHasEnded(run)))
  const serve = (startIndex: number) => readAcrossCuts({
    open: (index) => run.getReadable({ startIndex: index }),
    startIndex,
    isLive,
    deadlineAt,
    reopenDelayMs: input.reopenDelayMs,
  }).pipeThrough(toUIChunks()).pipeThrough(stampFinishReason())

  if (input.mode === 'initial') {
    // Was `startIndex: -50`: the same window, resolved to an absolute index up front, because a
    // negative index cannot be re-opened from (ENG-1016). A run this request just created has
    // nothing behind it, and its stream may not exist yet to be asked about.
    const start = input.created
      ? 0 : Math.max(0, (await tailIndexOf(run)) + 1 - INITIAL_TAIL_WINDOW)
    return createUIMessageStreamResponse({
      stream: serve(start),
      headers: { ...headers, 'x-a47-agent-task-created': String(input.created) },
    })
  }
  const tailIndex = await tailIndexOf(run)
  const resolved = input.startIndex === undefined
    ? undefined : await rewindToStepBoundary(run, input.startIndex, tailIndex)
  const served = serve(resolved ?? 0)
  return createUIMessageStreamResponse({
    stream: input.startIndex === undefined ? served : served.pipeThrough(stripResumedStepMarkers()),
    headers: { ...headers, 'x-workflow-stream-tail-index': String(reportedTailIndex(input.startIndex, resolved, tailIndex)) },
  })
}

/**
 * -1 ("nothing written") when the stream cannot be asked about, e.g. before its first write. Asked
 * twice first: on a stream that has data, a one-off failure read as -1 would replay the whole turn.
 */
async function tailIndexOf(run: Run<unknown>): Promise<number> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await run.getReadable().getTailIndex()
    } catch {
      // Try once more, then treat the stream as empty.
    }
  }
  return -1
}
