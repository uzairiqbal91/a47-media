import { safeValidateTypes } from '@ai-sdk/provider-utils'
import { uiMessageChunkSchema } from 'ai'
import { describe, expect, it } from 'vitest'

import { UI_STREAM_FINISH_REASON, stampFinishReason } from '../ui-stream-finish'

async function through(chunks: Array<Record<string, unknown>>) {
  const source = new ReadableStream<Record<string, unknown>>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(chunk))
      controller.close()
    },
  })
  const out: Array<Record<string, unknown>> = []
  for await (const chunk of source.pipeThrough(stampFinishReason()) as unknown as AsyncIterable<Record<string, unknown>>) {
    out.push(chunk)
  }
  return out
}

describe('stampFinishReason (ENG-424)', () => {
  it('gives a bare finish chunk a reason, because the panel reads its absence as "cut off"', async () => {
    // This is what `createModelCallToUIChunkTransform()` emits from its `flush`, verbatim.
    const out = await through([{ type: 'text-delta', delta: 'hi' }, { type: 'finish' }])

    expect(out[1]).toEqual({ type: 'finish', finishReason: UI_STREAM_FINISH_REASON })
  })

  it('does not overwrite a reason the stream already carried', async () => {
    const out = await through([{ type: 'finish', finishReason: 'stop' }])

    expect(out[0]).toEqual({ type: 'finish', finishReason: 'stop' })
  })

  it('leaves every other chunk untouched, including one that merely mentions a reason', async () => {
    const input = [
      { type: 'start' },
      { type: 'start-step' },
      { type: 'tool-output-available', toolCallId: 'call-1', output: { finishReason: null } },
      { type: 'finish-step' },
    ]

    const out = await through(input)

    expect(out).toEqual(input)
  })

  /**
   * THE TEST THAT WAS MISSING.
   *
   * The first version of this file asserted `UI_STREAM_FINISH_REASON === 'unknown'` — it pinned the
   * string the code had chosen, which is not the same as asking whether the wire accepts it. It does
   * not: `uiMessageChunkSchema` validates this field against a closed enum, the client parses EVERY
   * chunk through that schema, and 'unknown' made the transport throw `AI_TypeValidationError` on
   * the closing chunk of every stream. Three consecutive throws exhausted its error budget and the
   * panel showed "Connection to agent lost. Please try again." — on a turn that had already
   * finished and filed its article.
   *
   * So validate against the SDK's own schema, not against our own opinion.
   */
  it('emits a closing chunk the AI SDK will actually parse', async () => {
    const out = await through([{ type: 'finish' }])

    const result = await safeValidateTypes({ value: out[0], schema: uiMessageChunkSchema })

    expect(result.success).toBe(true)
  })

  it('rejects a reason the protocol does not enumerate, so this cannot regress silently', async () => {
    const result = await safeValidateTypes({
      value: { type: 'finish', finishReason: 'unknown' },
      schema: uiMessageChunkSchema,
    })

    // Proof the check above is load-bearing: the value we shipped first fails it.
    expect(result.success).toBe(false)
  })

  it('reports a reason it can stand behind, not a claimed success', async () => {
    // The seam does not know why the model stopped, and a stream also closes when a run FAILED.
    // Asserting 'stop' would be a success this code never verified; 'other' is the enum's own word
    // for "ended, for none of the enumerated reasons".
    expect(UI_STREAM_FINISH_REASON).toBe('other')
  })
})
