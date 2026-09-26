/**
 * ENG-844 — an extension joined onto its original shows the joined video as its one result, with
 * the new part kept aside as a secondary download. Every other job shows its outputs as saved.
 */
import { describe, expect, it } from 'vitest'
import { splitOutputs } from '../views'

const asset = (storage_path: string) => ({ storage_path }) as never as Parameters<typeof splitOutputs>[0][number]

describe('splitOutputs', () => {
  it('makes the joined video the result, whatever order the rows come back in', () => {
    const part = asset('generated/u/j/0.mp4')
    const joined = asset('generated/u/j/joined.mp4')
    expect(splitOutputs([part, joined])).toEqual({ results: [joined], extensionPart: part })
    expect(splitOutputs([joined, part])).toEqual({ results: [joined], extensionPart: part })
  })

  it('keeps every output as a result when nothing was joined', () => {
    const outputs = [asset('generated/u/j/0.png'), asset('generated/u/j/1.png')]
    expect(splitOutputs(outputs)).toEqual({ results: outputs, extensionPart: null })
    expect(splitOutputs([])).toEqual({ results: [], extensionPart: null })
  })
})
