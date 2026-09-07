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
 * Total wait before the queue gives up and falls back to Layer 1's behaviour.
 *
 * A bound is required, not cosmetic: the turn being waited on may itself be stuck, and a queue with
 * no deadline would retry in silence until the tab closed, with the operator's message visible
 * nowhere it can be recovered from.
 */
export const QUEUE_MAX_WAIT_MS = 120_000

export const QUEUE_WAITING_NOTICE = 'Waiting for the current message to finish…'

/** Shown when the deadline passes. The text goes back to the composer at the same moment. */
export const QUEUE_GAVE_UP_NOTICE
  = 'The previous message is still running after two minutes. Your text is back in the box — send it again when you are ready.'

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

export function queueExpired(queued: Pick<QueuedSend, 'startedAt'>, now: number): boolean {
  return now - queued.startedAt >= QUEUE_MAX_WAIT_MS
}
