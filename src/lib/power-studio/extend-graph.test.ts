import { describe, expect, it } from 'vitest'
import { deserializeGraphState, parseGraphStateInput } from '@/lib/power-studio/graph-state'
import { resolveVideoRunRequest } from '@/components/power-studio/power-studio-run-video'
import { EXTEND_PROMPT, buildExtendGraph, extendClipError, extendPromptText } from './extend-graph'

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
    expect(resolved.request.prompt).toBe(EXTEND_PROMPT)
    expect(resolved.request.model).toBe('seedance-2-5')
    expect(resolved.request.draftPreview).toBeUndefined()
    expect(resolved.request.options.duration).toBe(5)
    expect(resolved.request.options.resolution).toBe('720p')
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
    expect(extendClipError(1.5)).toMatch(/2 and 15/)
    expect(extendClipError(16)).toMatch(/2 and 15/)
    expect(extendClipError(6)).toBeNull()
  })
})
