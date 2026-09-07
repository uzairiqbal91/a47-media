/**
 * ENG-540 — holding a refused send until the conversation is free, instead of throwing it away.
 *
 * Layer 1 taught the panel to recognise a 429 and hand the operator their words back. That is
 * honest but still manual: the operator watches a spinner in another tab and re-sends by hand.
 *
 * The queue is the rest of it, and it is deliberately NOT a new mechanism. `create_agent_turn`
 * already resolves a repeat of the same `client_request_id` to the SAME task — the idempotency
 * lookup runs BEFORE the nonterminal check (20260722090000_agent_workflow_production.sql) — so
 * re-sending a refused turn with the id it was refused under can never produce a second turn. That
 * one property is what lets this live entirely in the browser: no table, no migration, no
 * server-side scheduler, and no way for a bug here to duplicate work.
 *
 * What the browser owns is only WHEN to try again, and when to stop trying.
 */

/** First re-attempt. Long enough that a turn ending normally is caught on the first or second try. */
export const QUEUE_RETRY_BASE_MS = 4_000
/** Added per attempt, so a long turn is not polled at a fixed rate for two minutes. */
export const QUEUE_RETRY_STEP_MS = 2_000
export const QUEUE_RETRY_MAX_MS = 12_000
/**
 * Spread. Two tabs refused by the same turn would otherwise retry in lockstep forever: one wins,
 * the other is refused again at the identical moment, and the pattern repeats.
 */
export const QUEUE_RETRY_JITTER_MS = 2_000

/**
 * Backstop, NOT the rule.
 *
 * The first version of this queue gave up on a fixed two-minute clock, and the clock was measuring
 * the wrong thing: an article turn routinely runs longer than two minutes, so the queue handed the
 * operator their text back while the very turn it was waiting for was still visibly working. The
 * wait is now decided by what the server says is running (see `queueGiveUpReason`), and this bound
 * exists only so a bug in that check cannot hold a message forever with no way to recover it.
 */
export const QUEUE_MAX_WAIT_MS = 600_000

/**
 * Consecutive refusals with NO live turn in sight before the queue stops believing the wait.
 *
 * More than one on purpose. The active-task endpoint reports a turn as `running` for seconds after
 * its stream ends — it still has rows to persist and a title to write — and can equally answer null
 * in the gap before a just-created turn becomes visible. One disagreement between "the server
 * refused us" and "the server shows nothing running" is timing. Three in a row is a refusal nobody
 * can explain, and the operator is better off holding their own words than watching a silent retry.
 */
export const QUEUE_MAX_UNEXPLAINED_REFUSALS = 3

export type QueueGiveUpReason =
  /** The backstop above: something is running and shows no sign of finishing. */
  | 'expired'
  /** Refused, repeatedly, with nothing running that accounts for it. */
  | 'unexplained'
  /** The queue lost its place — the operator switched conversations, or the transcript moved. */
  | 'dropped'

export const QUEUE_WAITING_NOTICE = 'Waiting for the current message to finish…'

/**
 * Shown instead when the turn being waited on has parked on a question.
 *
 * The wait is real, but it is no longer passive: the running turn cannot finish until somebody
 * answers, so telling the operator to keep waiting would be telling them to wait for themselves.
 */
export const QUEUE_WAITING_ON_QUESTION_NOTICE
  = 'Answer the question above — your message goes as soon as that turn finishes.'

/** Shown when the queue stops. In every case the text goes back to the composer at the same moment. */
export const QUEUE_GIVE_UP_NOTICES: Record<QueueGiveUpReason, string> = {
  expired: 'The previous message has been running for ten minutes and still has not finished. Your text is back in the box — send it again when you are ready.',
  unexplained: 'Your message could not be sent, and nothing is running that explains it. Your text is back in the box — send it again.',
  dropped: 'Your message was not sent. Your text is back in the box — send it again when you are ready.',
}

export interface QueuedSend {
  /**
   * The id the refused send carried. Re-sent verbatim, which is the whole safety argument: the
   * database resolves it to the same task rather than creating another.
   */
  clientRequestId: string
  /** The chat this belongs to. A retry must not fire into a conversation the operator switched to. */
  chatKey: string
  /** Restored to the composer if the queue is cancelled or times out. */
  text: string
  startedAt: number
}

/**
 * Linear backoff with jitter, capped. `random` is injected so the spread can be asserted rather
 * than hoped for.
 */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const step = Math.min(
    QUEUE_RETRY_BASE_MS + Math.max(attempt, 0) * QUEUE_RETRY_STEP_MS,
    QUEUE_RETRY_MAX_MS,
  )
  return step + Math.floor(random() * QUEUE_RETRY_JITTER_MS)
}

/**
 * Whether to stop waiting, and why — or `null` to keep waiting.
 *
 * `unexplainedRefusals` is the count of consecutive refusals the caller could NOT match to a live
 * turn on the conversation. That is the whole change from the first version: a wait is justified by
 * work actually running, not by a stopwatch, so a ten-minute article is waited out in full while a
 * refusal with nothing behind it is handed back in seconds.
 */
export function queueGiveUpReason(
  state: { startedAt: number; unexplainedRefusals: number },
  now: number,
): QueueGiveUpReason | null {
  if (now - state.startedAt >= QUEUE_MAX_WAIT_MS) return 'expired'
  if (state.unexplainedRefusals >= QUEUE_MAX_UNEXPLAINED_REFUSALS) return 'unexplained'
  return null
}

/**
 * Whether the turn now running belongs to THIS tab, for the purpose of showing it a question.
 *
 * Every tab open on a conversation sees the same live task. That is right for the transcript — the
 * conversation is shared, and its content is shared with it — and wrong for a question, which is an
 * instruction addressed to whoever wrote the prompt that raised it. A tab holding a refused send of
 * its own did not write that prompt: it is being asked to decide something it cannot see the reason
 * for, while its own words sit unsent.
 *
 * With no send held, every tab qualifies on purpose. A question that only one tab could ever answer
 * would be unanswerable the moment that tab was closed, or the operator moved to another device.
 */
export function queueOwnsThisTab(
  queued: QueuedSend | null,
  activeTaskId: string | null,
  startedTaskId: string | null,
): boolean {
  if (!queued) return true
  return activeTaskId !== null && activeTaskId === startedTaskId
}
