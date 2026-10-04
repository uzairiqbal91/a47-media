import { describe, expect, it } from 'vitest'
import {
  NODE_INPUT_KINDS,
  NODE_OUTPUT_KIND,
  FIRST_FRAME_HANDLE,
  isReferenceHandle,
  isValidPowerConnection,
  LAST_FRAME_HANDLE,
  referenceHandleId,
} from './power-studio-graph'

describe('power-studio-graph ports', () => {
  it('defines the five node kinds with typed IO', () => {
    expect(NODE_OUTPUT_KIND.prompt).toBe('text')
    expect(NODE_OUTPUT_KIND.uploadImage).toBe('image')
    expect(NODE_OUTPUT_KIND.imageGen).toBe('image')
    expect(NODE_OUTPUT_KIND.videoGen).toBe('video')
    expect(NODE_INPUT_KINDS.imageGen).toEqual(['text', 'image'])
    expect(NODE_INPUT_KINDS.videoGen).toEqual(['text', 'image', 'video'])
    expect(NODE_OUTPUT_KIND.uploadVideo).toBe('video')
    expect(NODE_INPUT_KINDS.uploadVideo).toEqual([])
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

  it('allows upload image into video gen reference port', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'u',
        targetId: 'v',
        sourceKind: 'uploadImage',
        targetKind: 'videoGen',
        targetHandle: referenceHandleId(1),
      }),
    ).toBe(true)
  })

  it('allows upload video into video gen reference port', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'u',
        targetId: 'v',
        sourceKind: 'uploadVideo',
        targetKind: 'videoGen',
        targetHandle: 'ref-2',
      }),
    ).toBe(true)
  })

  it('rejects video into image gen reference port', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'u',
        targetId: 'img',
        sourceKind: 'uploadVideo',
        targetKind: 'imageGen',
        targetHandle: 'ref-1',
      }),
    ).toBe(false)
  })

  it('allows a picture on First Frame and refuses a clip', () => {
    expect(
      isValidPowerConnection({
        sourceId: 'u',
        targetId: 'v',
        sourceKind: 'uploadImage',
        targetKind: 'videoGen',
        targetHandle: FIRST_FRAME_HANDLE,
      }),
    ).toBe(true)
    expect(
      isValidPowerConnection({
        sourceId: 'u',
        targetId: 'v',
        sourceKind: 'uploadVideo',
        targetKind: 'videoGen',
        targetHandle: LAST_FRAME_HANDLE,
      }),
    ).toBe(false)
  })

  it('parses reference handle ids', () => {
    expect(isReferenceHandle('ref-1')).toBe(true)
    expect(isReferenceHandle('image')).toBe(false)
    expect(referenceHandleId(3)).toBe('ref-3')
  })
})
