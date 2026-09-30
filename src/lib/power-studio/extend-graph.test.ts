import { describe, expect, it } from 'vitest'
import { deserializeGraphState, parseGraphStateInput } from '@/lib/power-studio/graph-state'
import { resolveVideoRunRequest } from '@/components/power-studio/power-studio-run-video'
import { EXTEND_PROMPT, applyExtendBoard, buildExtendGraph, extendClipError, extendPromptText } from './extend-graph'

const CLIP = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/extend-clip.mp4'

describe('buildExtendGraph', () => {
  it('wires a finished clip into Seedance for 5 new seconds', () => {
    const graph = buildExtendGraph({
      clipUrl: CLIP,
      durationSec: 6,
      generationId: '11111111-1111-4111-8111-111111111111',
      addedSeconds: 5,
    })
    expect(parseGraphStateInput(graph).ok).toBe(true)

    const flow = deserializeGraphState(graph)
    const resolved = resolveVideoRunRequest('video-1', flow.nodes, flow.edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.prompt).toBe('Extend @Video 1: What happens next')
    expect(resolved.request.model).toBe('seedance-2-5')
    expect(resolved.request.draftPreview).toBe(true)
    expect(resolved.request.options.duration).toBe(5)
    expect(resolved.request.options.ratio).toBe('adaptive')
    expect(resolved.request.options.omniReferenceTaskType).toBe('extend')
    expect(resolved.request.options.references).toEqual([
      expect.objectContaining({
        type: 'video',
        role: 'reference_video',
        url: CLIP,
        durationSec: 6,
      }),
    ])
  })

  it('uses 10 seconds when that length is chosen', () => {
    const graph = buildExtendGraph({
      clipUrl: CLIP,
      durationSec: 8,
      generationId: '22222222-2222-4222-8222-222222222222',
      addedSeconds: 10,
    })
    const flow = deserializeGraphState(graph)
    const resolved = resolveVideoRunRequest('video-1', flow.nodes, flow.edges)
    expect(resolved.ok).toBe(true)
    if (!resolved.ok) return
    expect(resolved.request.options.duration).toBe(10)
  })

  it('keeps a dragged layout on the three real blocks', () => {
    const graph = buildExtendGraph({
      clipUrl: CLIP,
      durationSec: 6,
      generationId: '11111111-1111-4111-8111-111111111111',
      addedSeconds: 5,
      positions: {
        prompt: { x: 12, y: 24 },
        upload: { x: 30, y: 40 },
        video: { x: 80, y: 10 },
      },
    })
    expect(graph.nodes.find(node => node.id === 'prompt-1')?.position).toEqual({ x: 12, y: 24 })
    expect(graph.nodes.find(node => node.id === 'upload-1')?.position).toEqual({ x: 30, y: 40 })
    expect(graph.nodes.find(node => node.id === 'video-1')?.position).toEqual({ x: 80, y: 10 })
    expect(graph.nodes.map(node => node.type)).toEqual(['prompt', 'uploadVideo', 'videoGen'])
  })

  it('keeps a block added from the catalog when the clip is stamped on', () => {
    const graph = buildExtendGraph({
      clipUrl: CLIP,
      durationSec: 6,
      generationId: '11111111-1111-4111-8111-111111111111',
      addedSeconds: 5,
    })
    graph.nodes.push({
      ...graph.nodes[0]!,
      id: 'prompt-extra',
      position: { x: 12, y: 400 },
    })
    const saved = applyExtendBoard(graph, {
      clipUrl: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/extend-copied.mp4',
      durationSec: 6,
      generationId: '11111111-1111-4111-8111-111111111111',
      addedSeconds: 10,
      prompt: 'she turns the bottle',
    })
    expect(saved.nodes.map(node => node.id)).toContain('prompt-extra')
    expect(saved.nodes.find(node => node.id === 'upload-1')?.data.previewUrl).toBe(
      'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/extend-copied.mp4',
    )
    expect(saved.nodes.find(node => node.id === 'video-1')?.data.options.duration).toBe(10)
    expect(saved.nodes.find(node => node.id === 'prompt-1')?.data.text).toBe('she turns the bottle')
  })

  it('keeps a custom prompt, and falls back when the box is empty', () => {
    expect(extendPromptText('  she turns the bottle  ')).toBe('she turns the bottle')
    expect(extendPromptText('   ')).toBe(EXTEND_PROMPT)
    const graph = buildExtendGraph({
      clipUrl: CLIP,
      durationSec: 6,
      generationId: '11111111-1111-4111-8111-111111111111',
      addedSeconds: 5,
      prompt: 'she turns the bottle',
    })
    expect(graph.nodes.find(node => node.id === 'prompt-1')?.data.text).toBe('she turns the bottle')
  })

  it('rejects clips Seedance cannot use as a reference', () => {
    expect(extendClipError(null)).toMatch(/no length/)
    expect(extendClipError(0)).toMatch(/no length/)
    expect(extendClipError(3)).toMatch(/4 and 30/)
    expect(extendClipError(31)).toMatch(/4 and 30/)
    expect(extendClipError(12)).toBeNull()
  })
})
