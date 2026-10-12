import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GRAPH_STATE,
  GRAPH_STATE_MAX_BYTES,
  assertGraphStateSize,
  deserializeGraphState,
  parseGraphStateInput,
  serializeGraphState,
} from './graph-state'

describe('power-studio graph_state helpers', () => {
  it('round-trips default starter graph', () => {
    const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
    const again = serializeGraphState(nodes, edges)
    expect(again.version).toBe(1)
    expect(again.nodes).toHaveLength(3)
    expect(again.edges).toHaveLength(1)
    expect(again.nodes.map(n => n.type)).toEqual(['prompt', 'imageGen', 'videoGen'])
    expect(again.edges[0]).toMatchObject({
      source: 'prompt-1',
      target: 'imageGen-1',
      sourceHandle: 'text',
      targetHandle: 'text',
    })
  })

  // ENG-1138 — a box saved on retired GPT Image 2 loads as GPT Image 2.5 Flare, title included.
  it('loads a saved GPT Image 2 box as GPT Image 2.5 Flare, keeping a custom title', () => {
    const starterImage = DEFAULT_GRAPH_STATE.nodes.find(node => node.type === 'imageGen')!
    const savedOnGpt2 = (id: string, label: string) => ({
      ...starterImage,
      id,
      data: { ...starterImage.data, label, modelId: 'gpt-image-2', catalogId: 'image-gpt-image-2' },
    })
    const { nodes } = deserializeGraphState({
      ...DEFAULT_GRAPH_STATE,
      nodes: [savedOnGpt2('a', 'GPT Image 2'), savedOnGpt2('b', 'Hero shot')],
      edges: [],
    })

    expect(nodes.map(node => [node.data.modelId, node.data.catalogId, node.data.label])).toEqual([
      ['gpt-image-2.5-flare', 'image-gpt-image-2.5-flare', 'GPT Image 2.5 Flare'],
      ['gpt-image-2.5-flare', 'image-gpt-image-2.5-flare', 'Hero shot'],
    ])
  })

  it('falls back to default when payload is invalid', () => {
    const { nodes } = deserializeGraphState({ version: 99, nodes: 'nope' })
    expect(nodes).toHaveLength(3)
  })

  it('rejects oversized graph_state', () => {
    const hugeText = 'x'.repeat(GRAPH_STATE_MAX_BYTES)
    const oversized = {
      version: 1 as const,
      nodes: [
        {
          id: 'prompt-1',
          type: 'prompt' as const,
          position: { x: 0, y: 0 },
          data: {
            kind: 'prompt' as const,
            label: 'Prompt',
            text: hugeText,
            status: 'idle' as const,
            previewUrl: null,
          },
        },
      ],
      edges: [],
    }
    expect(assertGraphStateSize(oversized).ok).toBe(false)
    const parsed = parseGraphStateInput(oversized)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.status).toBe(413)
  })

  it('accepts a valid compact graph_state', () => {
    const parsed = parseGraphStateInput(DEFAULT_GRAPH_STATE)
    expect(parsed.ok).toBe(true)
  })

  it('strips unknown React Flow fields on serialize', () => {
    const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
    const withUi = nodes.map(n => ({ ...n, selected: true, dragging: true }))
    const serialized = serializeGraphState(withUi, edges)
    expect(serialized.nodes[0]).not.toHaveProperty('selected')
    expect(serialized.nodes[0]).not.toHaveProperty('dragging')
  })

  it('round-trips catalog fields and generationId', () => {
    const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
    const withGen = nodes.map(node =>
      node.id === 'imageGen-1'
        ? {
            ...node,
            data: {
              ...node.data,
              generationId: 'gen-abc',
              previewUrl: 'https://cdn.example/out.png',
              status: 'done' as const,
            },
          }
        : node,
    )
    const serialized = serializeGraphState(withGen, edges)
    const image = serialized.nodes.find(n => n.id === 'imageGen-1')
    expect(image?.data).toMatchObject({
      catalogId: 'image-gpt-image-2.5-flare',
      modelId: 'gpt-image-2.5-flare',
      generationId: 'gen-abc',
      previewUrl: 'https://cdn.example/out.png',
      options: { quality: 'medium', size: '1:1' },
    })
    expect(image?.data.outputRuns?.length).toBe(1)
    expect(image?.data.activeOutputRunId).toBeTruthy()
    const video = serialized.nodes.find(n => n.id === 'videoGen-1')
    expect(video?.data.catalogId).toBe('video-seedance-2-5-frames')
    expect(video?.data.modelId).toBe('seedance-2-5')
  })

  it('seeds outputRuns from legacy outputVersions on serialize', () => {
    const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
    const withVersions = nodes.map(node =>
      node.id === 'videoGen-1'
        ? {
            ...node,
            data: {
              ...node.data,
              status: 'done' as const,
              previewUrl: 'https://cdn.example/a.mp4',
              generationId: 'vid-a',
              outputVersions: [
                { generationId: 'vid-a', url: 'https://cdn.example/a.mp4' },
                { generationId: 'vid-b', url: 'https://cdn.example/b.mp4' },
              ],
              outputRuns: [],
              activeOutputRunId: null,
            },
          }
        : node,
    )
    const serialized = serializeGraphState(withVersions, edges)
    const video = serialized.nodes.find(n => n.id === 'videoGen-1')?.data
    expect(video?.outputRuns).toHaveLength(1)
    expect(video?.outputRuns?.[0]?.versions).toHaveLength(2)
    expect(video?.activeOutputRunId).toBe(video?.outputRuns?.[0]?.id)
  })

  // ENG-1191 — a Scale chart Run holds 2 takes; the one the person picks must survive a save and reload.
  it('keeps the picked take of a multi-take Run, and falls back to its first take otherwise', () => {
    const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
    const run = {
      id: 'run-1',
      at: '2026-10-11T00:00:00.000Z',
      versions: [
        { generationId: 'take-1', url: 'https://cdn.example/1.png' },
        { generationId: 'take-2', url: 'https://cdn.example/2.png' },
      ],
    }
    const picked = (generationId: string) =>
      nodes.map(node =>
        node.id === 'imageGen-1'
          ? {
              ...node,
              data: {
                ...node.data,
                status: 'done' as const,
                previewUrl: `https://cdn.example/${generationId}.png`,
                generationId,
                outputVersions: run.versions,
                outputRuns: [run],
                activeOutputRunId: 'run-1',
              },
            }
          : node,
      )
    const image = (generationId: string) => {
      const reloaded = deserializeGraphState(serializeGraphState(picked(generationId), edges))
      return reloaded.nodes.find(n => n.id === 'imageGen-1')?.data
    }
    expect(image('take-2')).toMatchObject({ generationId: 'take-2', previewUrl: 'https://cdn.example/2.png' })
    expect(image('not-in-run')).toMatchObject({ generationId: 'take-1', previewUrl: 'https://cdn.example/1.png' })
  })

  it('drops blob preview URLs and durable-ifies signed Studio URLs on serialize', () => {
    const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    try {
      const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
      const signed =
        'https://proj.supabase.co/storage/v1/object/sign/ai-generated-images/user-1/ref.jpg?token=abc'
      const withMedia = nodes.map(node =>
        node.id === 'imageGen-1'
          ? { ...node, data: { ...node.data, previewUrl: signed, status: 'done' as const } }
          : node.id === 'videoGen-1'
            ? {
                ...node,
                data: { ...node.data, previewUrl: 'blob:http://localhost/1', status: 'done' as const },
              }
            : node,
      )
      const serialized = serializeGraphState(withMedia, edges)
      expect(serialized.nodes.find(n => n.id === 'imageGen-1')?.data.previewUrl).toBe(
        'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/user-1/ref.jpg',
      )
      expect(serialized.nodes.find(n => n.id === 'videoGen-1')?.data.previewUrl).toBeNull()
      const uploadVideo = {
        ...nodes.find(node => node.id === 'videoGen-1')!,
        id: 'uploadVideo-1',
        type: 'uploadVideo' as const,
        data: {
          ...nodes.find(node => node.id === 'videoGen-1')!.data,
          kind: 'uploadVideo' as const,
          previewUrl:
            'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/uploads/clip.mp4?token=fresh',
          status: 'done' as const,
        },
      }
      const savedUpload = serializeGraphState([uploadVideo], []).nodes[0]?.data.previewUrl
      expect(savedUpload).toBe(
        'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/clip.mp4',
      )
      expect(savedUpload).not.toContain('token=')
      const signedSave = parseGraphStateInput({
        ...DEFAULT_GRAPH_STATE,
        nodes: DEFAULT_GRAPH_STATE.nodes.map(node =>
          node.id === 'videoGen-1'
            ? { ...node, data: { ...node.data, previewUrl: 'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/uploads/clip.mp4?token=fresh', status: 'done' as const } }
            : node,
        ),
      })
      expect(signedSave.ok).toBe(true)
      if (signedSave.ok) {
        const stored = signedSave.state.nodes.find(node => node.id === 'videoGen-1')?.data.previewUrl
        expect(stored).toBe('https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/uploads/clip.mp4')
        expect(stored).not.toContain('token=')
      }
    } finally {
      if (previousSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl
    }
  })
})
