/**
 * STAMP A REASON ON THE STREAM'S CLOSING CHUNK (ENG-424).
 *
 * `ChatPanel.handleTurnFinish` decides whether a turn ENDED or was CUT OFF by asking whether the
 * SDK handed it a `finishReason`. That is the right question. The problem is that on our two agent
 * routes the answer was always "no", so every completed turn was read as a dropped one.
 *
 * The chain:
 *
 *   - `createModelCallToUIChunkTransform()` closes a stream in its `flush` with a BARE
 *     `{ type: 'finish' }`. No `finishReason` field.
 *   - `toUIMessageChunk()` has no `case 'finish'` at all, so no workflow chunk ever becomes one
 *     either. The flush chunk is the only `finish` these routes emit.
 *   - The AI SDK sets `state.finishReason` only inside `if (chunk.finishReason != null)`. A bare
 *     `finish` leaves it `undefined`.
 *   - `onFinish` therefore reports `finishReason: undefined` on a perfectly healthy turn, and the
 *     panel's `if (!finishReason)` branch re-attaches instead of resetting its allowance.
 *
 * On a short turn nobody noticed: the re-attach found no active task, cleared the spinner and
 * pulled the persisted rows, which looks identical to working. On a long turn the task IS still
 * running, so it resumed, ended the same way, and re-attached again — spending the whole
 * five-reconnect allowance in a handful of hops rather than the ~25 minutes it was sized for.
 * That is the false "This turn is taking too long" banner on prod run 59206d50 (709s, completed).
 *
 * Why the suite was green: `__tests__/components/workspace/ChatPanel-workflow.test.tsx` builds its
 * happy path from `{ type: 'finish', finishReason: 'stop' }` — a chunk shape production never
 * produced. The tests measured the fixture.
 *
 * WHY 'other', AND WHY NOT 'unknown'. This seam genuinely does not know why the model stopped —
 * the vendor transform discards that on the way in — and a stream also closes when a run FAILED, so
 * stamping 'stop' would assert a success nothing verified. The honest answer is "ended, for none of
 * the reasons this protocol enumerates", which is exactly what 'other' means.
 *
 * It is ALSO the only honest answer the wire will accept. `uiMessageChunkSchema` validates this
 * field against `z.enum(['stop','length','content-filter','tool-calls','error','other'])`, and the
 * client parses every chunk through it. 'unknown' shipped here first and was rejected on the
 * preview: the transport threw `AI_TypeValidationError` on the closing chunk of every stream, burnt
 * its three-consecutive-error budget, and the panel showed "Connection to agent lost. Please try
 * again." three times — on a turn whose article had already been written and filed. The value is
 * not free-form; check the enum before changing it.
 *
 * This is safe to apply unconditionally because a `finish` reaches it only when the turn's stream
 * really ended. That premise was FALSE until ENG-1016: the workflow server ends a read of a live run
 * cleanly about two minutes in, and the flush answered that with `finish` too. `readAcrossCuts` in
 * `ui-stream-response.ts` now re-opens such a read, and a response that runs out of time ends
 * without `finish`, so the cut-off case still re-attaches, which is the behaviour the panel was
 * built around.
 */
export const UI_STREAM_FINISH_REASON = 'other'

interface MaybeFinishChunk {
  type?: string
  finishReason?: unknown
}

export function stampFinishReason<T extends MaybeFinishChunk>(): TransformStream<T, T> {
  return new TransformStream<T, T>({
    transform(chunk, controller) {
      if (chunk?.type === 'finish' && chunk.finishReason == null) {
        controller.enqueue({ ...chunk, finishReason: UI_STREAM_FINISH_REASON })
        return
      }
      controller.enqueue(chunk)
    },
  })
}
