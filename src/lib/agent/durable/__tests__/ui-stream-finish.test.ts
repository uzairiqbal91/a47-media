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

  it('reports a reason it can actually stand behind, not a claimed success', async () => {
    // The seam does not know why the model stopped, and a stream also closes when a run FAILED.
    // Asserting 'stop' there would be a success this code never verified.
    expect(UI_STREAM_FINISH_REASON).toBe('unknown')
    expect(UI_STREAM_FINISH_REASON).toBeTruthy()
  })
})
