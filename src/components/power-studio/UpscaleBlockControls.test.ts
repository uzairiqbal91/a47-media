import { describe, expect, it } from 'vitest'
import { createPowerNodeData, isValidPowerConnection, type PowerNodeKind } from './power-studio-graph'
import { topazChoiceOf, upscaleSourceForNode } from './UpscaleBlockControls'

function node(id: string, kind: PowerNodeKind, patch: Partial<ReturnType<typeof createPowerNodeData>> = {}) {
  return { id, data: { ...createPowerNodeData(kind), ...patch } }
}

describe('Upscale block (ENG-1250)', () => {
  it('accepts a video wire and refuses an image wire', () => {
    const wire = (sourceKind: PowerNodeKind) =>
      isValidPowerConnection({ sourceId: 'a', targetId: 'u', sourceKind, targetKind: 'upscale', targetHandle: 'video' })
    expect(wire('videoGen')).toBe(true)
    expect(wire('uploadVideo')).toBe(true)
    expect(wire('upscale')).toBe(true)
    expect(wire('uploadImage')).toBe(false)
  })

  it('sends a wired AI video by its library id', () => {
    const nodes = [node('v', 'videoGen', { generationId: 'gen-1', previewUrl: 'https://x/v.mp4' }), node('u', 'upscale')]
    const edges = [{ source: 'v', target: 'u', targetHandle: 'video' }]
    expect(upscaleSourceForNode('u', nodes, edges)).toEqual({ generationId: 'gen-1' })
  })

  it('sends any other video block\'s result by its library id (ENG-1249)', () => {
    const nodes = [node('r', 'reframe', { generationId: 'gen-2', previewUrl: 'https://x/library/r.mp4' }), node('u', 'upscale')]
    const edges = [{ source: 'r', target: 'u', targetHandle: 'video' }]
    expect(upscaleSourceForNode('u', nodes, edges)).toEqual({ generationId: 'gen-2' })
  })

  it('sends an uploaded clip by its stored link, but not a local preview', () => {
    const edges = [{ source: 'c', target: 'u', targetHandle: 'video' }]
    const stored = [node('c', 'uploadVideo', { previewUrl: 'https://x/clip.mp4' }), node('u', 'upscale')]
    const local = [node('c', 'uploadVideo', { previewUrl: 'blob:http://localhost/1' }), node('u', 'upscale')]
    expect(upscaleSourceForNode('u', stored, edges)).toEqual({ uploadUrl: 'https://x/clip.mp4' })
    expect(upscaleSourceForNode('u', local, edges)).toBeNull()
  })

  it('has nothing to send until a video is wired in', () => {
    expect(upscaleSourceForNode('u', [node('u', 'upscale')], [])).toBeNull()
  })

  it('sends only the picked model\'s settings, defaulting to Proteus', () => {
    expect(topazChoiceOf({ options: {} })).toEqual({ model: 'prob-4', settings: {} })
    expect(topazChoiceOf({ options: { topazModel: 'ast-2', topazCreativity: 0.5, topazPrompt: ' skin ', topazSharpness: 2 } })).toEqual({
      model: 'ast-2',
      settings: { creativity: 0.5, prompt: 'skin' },
    })
    expect(topazChoiceOf({ options: { topazModel: 'slp-2.6' } })).toEqual({ model: 'slp-2.6', settings: { sharpness: 5 } })
  })
})
