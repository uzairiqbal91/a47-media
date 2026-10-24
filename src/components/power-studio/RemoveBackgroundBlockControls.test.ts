import { describe, expect, it } from 'vitest'
import {
  createPowerNodeData,
  isValidPowerConnection,
  NODE_OUTPUT_KIND,
  REMOVE_BG_MEDIA_HANDLE,
  removeBgKindFor,
  type PowerNodeKind,
} from './power-studio-graph'
import { runRequirementsFor } from './power-studio-run-requirements'
import { removeBgQualityOf, removeBgSourceForNode, removeBgSubjectOf } from './RemoveBackgroundBlockControls'

function node(id: string, kind: PowerNodeKind, patch: Partial<ReturnType<typeof createPowerNodeData>> = {}) {
  return { id, data: { ...createPowerNodeData(kind), ...patch } }
}

const wire = (source: string) => [{ source, target: 'r', targetHandle: REMOVE_BG_MEDIA_HANDLE }]

describe('Remove background block (ENG-1495)', () => {
  it('takes a photo or a video on its one input, and never text', () => {
    const connect = (sourceKind: PowerNodeKind, targetKind: PowerNodeKind = 'removeBgImage') =>
      isValidPowerConnection({ sourceId: 'a', targetId: 'r', sourceKind, targetKind, targetHandle: REMOVE_BG_MEDIA_HANDLE })
    expect(connect('uploadImage')).toBe(true)
    expect(connect('imageGen')).toBe(true)
    expect(connect('uploadVideo')).toBe(true)
    expect(connect('videoGen', 'removeBgVideo')).toBe(true)
    expect(connect('prompt')).toBe(false)
    // The media port belongs to Remove background only.
    expect(connect('uploadImage', 'upscale')).toBe(false)
  })

  it('becomes the photo or the video kind of what is wired in', () => {
    expect(removeBgKindFor('image')).toBe('removeBgImage')
    expect(removeBgKindFor('video')).toBe('removeBgVideo')
    expect(removeBgKindFor('text')).toBeNull()
    expect(NODE_OUTPUT_KIND.removeBgImage).toBe('image')
    expect(NODE_OUTPUT_KIND.removeBgVideo).toBe('video')
    expect(runRequirementsFor(createPowerNodeData('removeBgVideo')).output).toBe('video')
  })

  it('sends a wired AI photo or video by its library id', () => {
    const photo = [node('i', 'imageGen', { generationId: 'img-1', previewUrl: 'https://x/p.png' }), node('r', 'removeBgImage')]
    const video = [node('v', 'videoGen', { generationId: 'vid-1' }), node('r', 'removeBgVideo')]
    expect(removeBgSourceForNode('r', photo, wire('i'))).toEqual({ kind: 'image', generationId: 'img-1' })
    expect(removeBgSourceForNode('r', video, wire('v'))).toEqual({ kind: 'video', generationId: 'vid-1' })
  })

  it('sends an upload by its stored link, but not a local preview', () => {
    const stored = [node('c', 'uploadVideo', { previewUrl: 'https://x/clip.mp4' }), node('r', 'removeBgVideo')]
    const local = [node('c', 'uploadImage', { previewUrl: 'blob:http://localhost/1' }), node('r', 'removeBgImage')]
    expect(removeBgSourceForNode('r', stored, wire('c'))).toEqual({ kind: 'video', uploadUrl: 'https://x/clip.mp4' })
    expect(removeBgSourceForNode('r', local, wire('c'))).toBeNull()
  })

  it('has nothing to send until something is wired in', () => {
    expect(removeBgSourceForNode('r', [node('r', 'removeBgImage')], [])).toBeNull()
  })

  it('starts on Product and Standard', () => {
    expect(removeBgSubjectOf({ options: {} })).toBe('product')
    expect(removeBgQualityOf({ options: {} })).toBe('standard')
    expect(removeBgSubjectOf({ options: { removeBgSubject: 'person' } })).toBe('person')
    expect(removeBgQualityOf({ options: { removeBgQuality: 'high' } })).toBe('high')
  })
})
