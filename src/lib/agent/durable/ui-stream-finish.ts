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
 * WHY 'unknown' AND NOT 'stop'. The panel only checks that a reason is present, and this seam
 * genuinely does not know why the model stopped — the vendor transform discards that on the way in.
 * A stream can also close because the run FAILED, and stamping 'stop' there would assert a success
 * nothing verified. 'unknown' is the AI SDK's own word for "ended, reason not carried", which is
 * exactly what we can honestly say.
 *
 * This is safe to apply unconditionally because `flush` runs ONLY when the source ended on its own.
 * A function killed at `maxDuration` never flushes, and neither does a cancelled stream — so the
 * cut-off case still arrives with no `finish` chunk and still re-attaches, which is the behaviour
 * the panel was built around.
 */
export const UI_STREAM_FINISH_REASON = 'unknown'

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
