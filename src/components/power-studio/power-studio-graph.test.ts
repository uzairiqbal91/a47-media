import { describe, expect, it } from 'vitest'
import { NODE_INPUT_KINDS, NODE_OUTPUT_KIND, isValidPowerConnection } from './power-studio-graph'

describe('power-studio-graph ports', () => {
  it('defines the four B1 node kinds with typed IO', () => {
    expect(NODE_OUTPUT_KIND.prompt).toBe('text')
    expect(NODE_OUTPUT_KIND.uploadImage).toBe('image')
    expect(NODE_OUTPUT_KIND.imageGen).toBe('image')
    expect(NODE_OUTPUT_KIND.videoGen).toBe('video')
    expect(NODE_INPUT_KINDS.imageGen).toEqual(['text'])
    expect(NODE_INPUT_KINDS.videoGen).toEqual(['text', 'image'])
  })

  it('rejects a video text input when the target handle is missing', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'p',
        targetId: 'v',
        sourceKind: 'prompt',
        targetKind: 'videoGen',
        targetHandle: null,
      }),
    ).toBe(false)
  })

  it('allows upload image into video gen image port', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'u',
        targetId: 'v',
        sourceKind: 'uploadImage',
        targetKind: 'videoGen',
        targetHandle: 'image',
      }),
    ).toBe(true)
  })
})
