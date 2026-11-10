import { describe, expect, it } from 'vitest'
import { createPowerNodeData } from '@/components/power-studio/power-studio-graph'
import { REFRAME_PROMPT_MAX_CHARS } from '@/lib/video-reframe/reframe-shape'
import {
  DEFAULT_GRAPH_STATE,
  GRAPH_STATE_MAX_BYTES,
  assertGraphStateSize,
  deserializeGraphState,
  parseGraphStateInput,
  parseStoredGraphStateInput,
  serializeGraphState,
  withForeignGraph,
  withPendingVideoJobs,
  type PowerGraphState,
} from './graph-state'

describe('power-studio graph_state helpers', () => {
  it('keeps a started video job id on the block that was running', () => {
    const next = withPendingVideoJobs(DEFAULT_GRAPH_STATE, 'videoGen-1', [' job-1 ', 'job-1', 'job-2'])
    const video = next.nodes.find(node => node.id === 'videoGen-1')
    expect(video?.data).toMatchObject({ status: 'running', pendingGenerationIds: ['job-1', 'job-2'] })
    expect(next.nodes).toHaveLength(DEFAULT_GRAPH_STATE.nodes.length)
    expect(withPendingVideoJobs(DEFAULT_GRAPH_STATE, 'missing', ['job-1'])).toBe(DEFAULT_GRAPH_STATE)
  })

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

  // ENG-1453 — a block remembers which take is a 1080p, so its header says so after reopening.
  it('keeps the 1080p of a Seedance take across save and reopen', () => {
    const starterVideo = DEFAULT_GRAPH_STATE.nodes.find(node => node.type === 'videoGen')!
    const saved = (finalTakes: unknown) => ({
      ...DEFAULT_GRAPH_STATE,
      nodes: [{ ...starterVideo, data: { ...starterVideo.data, finalTakes } }],
      edges: [],
    })
    const reopened = deserializeGraphState(serializeGraphState(deserializeGraphState(saved([{ previewId: 'draft-1', finalId: 'hd-1' }])).nodes, []))
    expect(reopened.nodes[0]?.data.finalTakes).toEqual([{ previewId: 'draft-1', finalId: 'hd-1' }])
    // A bad list is dropped; the block itself still loads.
    const bad = deserializeGraphState(saved([{ previewId: '', finalId: 'x' }]))
    expect(bad.nodes.map(node => node.id)).toEqual([starterVideo.id])
    expect(bad.nodes[0]?.data.finalTakes).toBeUndefined()
    expect(serializeGraphState(deserializeGraphState(DEFAULT_GRAPH_STATE).nodes, []).nodes[2]?.data).not.toHaveProperty('finalTakes')
  })

  it('falls back to default when payload is invalid', () => {
    const { nodes } = deserializeGraphState({ version: 99, nodes: 'nope' })
    expect(nodes).toHaveLength(3)
  })

  it('rejects oversized graph_state', () => {
    const hugeText = 'x'.repeat(GRAPH_STATE_MAX_BYTES)
    const prompt = DEFAULT_GRAPH_STATE.nodes[0]
    const oversized: PowerGraphState = {
      ...DEFAULT_GRAPH_STATE,
      nodes: [{ ...prompt, data: { ...prompt.data, text: hugeText } }],
      edges: [],
    }
    expect(assertGraphStateSize(oversized as PowerGraphState).ok).toBe(false)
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

  it('ENG-588: saves a signed Mission Control picture (A47, hero-images) as its public pointer', () => {
    const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
    try {
      const signed = 'https://proj.supabase.co/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-2.png?token=eyJh.eyJ1.c2ln'
      const pointer = 'https://proj.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-2.png'
      const { nodes, edges } = deserializeGraphState(DEFAULT_GRAPH_STATE)
      const serialized = serializeGraphState(
        nodes.map(node => node.id === 'imageGen-1' ? { ...node, data: { ...node.data, previewUrl: signed, status: 'done' as const } } : node),
        edges,
      )
      expect(serialized.nodes.find(n => n.id === 'imageGen-1')?.data.previewUrl).toBe(pointer)
      const saved = parseGraphStateInput({
        ...DEFAULT_GRAPH_STATE,
        nodes: DEFAULT_GRAPH_STATE.nodes.map(node =>
          node.id === 'imageGen-1' ? { ...node, data: { ...node.data, previewUrl: signed, status: 'done' as const } } : node,
        ),
      })
      expect(saved.ok).toBe(true)
      if (saved.ok) {
        expect(saved.state.nodes.find(node => node.id === 'imageGen-1')?.data.previewUrl).toBe(pointer)
        expect(JSON.stringify(saved.state)).not.toContain('token=')
      }
    } finally {
      if (previousSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl
    }
  })

  // ENG-1314 — a block saved by a newer build used to blank the whole project, and the
  // next autosave wiped it. Topaz `upscale` is a known kind on this branch, so the stand-in
  // is a kind this build does not know.
  describe('blocks from a newer build', () => {
    const video = DEFAULT_GRAPH_STATE.nodes.find(node => node.type === 'videoGen')!
    const prompt = DEFAULT_GRAPH_STATE.nodes.find(node => node.type === 'prompt')!
    const future = {
      id: 'lipsync-5',
      type: 'lipSync',
      position: { x: 1580, y: 3120 },
      data: { kind: 'lipSync', label: 'Lip sync', status: 'idle', options: { voice: 'maia' }, futureField: [1, 2] },
    }
    const saved = {
      version: 1,
      nodes: [prompt, { ...video, id: 'videoGen-4' }, future],
      edges: [
        { id: 'e-text', source: 'prompt-1', target: 'videoGen-4', sourceHandle: 'text', targetHandle: 'text' },
        { id: 'e-up', source: 'videoGen-4', target: 'lipsync-5', sourceHandle: 'video', targetHandle: 'video' },
      ],
    }

    it('loads every known block and sets the unknown one aside', () => {
      const { nodes, edges, foreign } = deserializeGraphState(saved)
      expect(nodes.map(node => node.id)).toEqual(['prompt-1', 'videoGen-4'])
      expect(edges.map(edge => edge.id)).toEqual(['e-text'])
      expect(foreign.nodes).toEqual([future])
      expect(foreign.edges.map(edge => edge.id)).toEqual(['e-up'])
    })

    it('writes the unknown block and its wire back unchanged on save', () => {
      const { nodes, edges, foreign } = deserializeGraphState(saved)
      const moved = nodes.map(node => (node.id === 'prompt-1' ? { ...node, position: { x: 99, y: 99 } } : node))
      const next = withForeignGraph(serializeGraphState(moved, edges), foreign)
      expect(next.nodes.map(node => node.id)).toEqual(['prompt-1', 'videoGen-4', 'lipsync-5'])
      expect(next.nodes.find(node => node.id === 'lipsync-5')).toEqual(future)
      expect(next.edges.map(edge => edge.id)).toEqual(['e-text', 'e-up'])
      expect(next.nodes[0]?.position).toEqual({ x: 99, y: 99 })

      const stored = parseStoredGraphStateInput(next)
      expect(stored.ok).toBe(true)
      if (stored.ok) expect(stored.state.nodes.find(node => node.id === 'lipsync-5')).toEqual(future)
    })

    it('drops a wire to the unknown block once its other end is deleted here', () => {
      const { nodes, edges, foreign } = deserializeGraphState(saved)
      const next = withForeignGraph(
        serializeGraphState(nodes.filter(node => node.id !== 'videoGen-4'), edges.filter(edge => edge.id !== 'e-text')),
        foreign,
      )
      expect(next.nodes.map(node => node.id)).toEqual(['prompt-1', 'lipsync-5'])
      expect(next.edges).toEqual([])
    })

    it('keeps the other blocks when one known block is malformed', () => {
      const broken = { ...video, id: 'videoGen-9', data: { ...video.data, status: 'exploded' } }
      const { nodes, foreign } = deserializeGraphState({ ...saved, nodes: [...saved.nodes, broken] })
      expect(nodes.map(node => node.id)).toEqual(['prompt-1', 'videoGen-4'])
      expect(foreign.nodes.map(node => node.id)).toEqual(['lipsync-5', 'videoGen-9'])
    })

    // ENG-1985 — a known block this build can't read used to be dropped on load, so the next
    // autosave deleted it. It is now kept verbatim, like a block from a newer build.
    it('keeps a malformed known block, and its wire, through load and save', () => {
      const broken = { ...video, id: 'videoGen-9', data: { ...video.data, status: 'exploded' } }
      const wire = { id: 'e-broken', source: 'prompt-1', target: 'videoGen-9', sourceHandle: 'text', targetHandle: 'text' }
      const { nodes, edges, foreign } = deserializeGraphState({
        ...saved,
        nodes: [...saved.nodes, broken],
        edges: [...saved.edges, wire],
      })
      expect(foreign.nodes).toContainEqual(broken)
      expect(foreign.edges.map(edge => edge.id)).toContain('e-broken')

      const next = withForeignGraph(serializeGraphState(nodes, edges), foreign)
      expect(next.nodes.find(node => node.id === 'videoGen-9')).toEqual(broken)
      expect(next.edges.map(edge => edge.id)).toContain('e-broken')

      const stored = parseStoredGraphStateInput(next)
      expect(stored.ok).toBe(true)
      if (stored.ok) expect(stored.state.nodes.find(node => node.id === 'videoGen-9')).toEqual(broken)
    })

    it('saves a kept malformed block with durable media pointers, never a signed link (ENG-691)', () => {
      const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
      try {
        const signed = 'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/out.mp4?token=fresh'
        const pointer = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user-1/out.mp4'
        const broken = {
          ...video,
          id: 'videoGen-9',
          data: {
            ...video.data,
            status: 'exploded',
            previewUrl: signed,
            outputVersions: [{ generationId: 'gen-1', url: signed }],
          },
        }
        const { nodes, edges, foreign } = deserializeGraphState({ ...saved, nodes: [...saved.nodes, broken] })
        const stored = parseStoredGraphStateInput(withForeignGraph(serializeGraphState(nodes, edges), foreign))
        expect(stored.ok).toBe(true)
        if (!stored.ok) return
        const kept = stored.state.nodes.find(node => node.id === 'videoGen-9')
        expect(kept?.data).toMatchObject({ status: 'exploded', previewUrl: pointer })
        expect(JSON.stringify(stored.state)).not.toContain('token=')
      } finally {
        if (previousSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
        else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl
      }
    })

    it('still falls back to the starter for an unreadable graph', () => {
      for (const raw of [null, 'nope', { version: 2, nodes: [], edges: [] }, { version: 1 }]) {
        const { nodes, foreign } = deserializeGraphState(raw)
        expect(nodes.map(node => node.id)).toEqual(['prompt-1', 'imageGen-1', 'videoGen-1'])
        expect(foreign.nodes).toEqual([])
      }
    })

    it('saving a project keeps a malformed known block verbatim, but known-only parsing rejects it', () => {
      const broken = { ...video, data: { ...video.data, status: 'exploded' } }
      const stored = parseStoredGraphStateInput({ ...DEFAULT_GRAPH_STATE, nodes: [broken] })
      expect(stored.ok).toBe(true)
      if (stored.ok) expect(stored.state.nodes).toEqual([broken])
      expect(parseGraphStateInput({ ...DEFAULT_GRAPH_STATE, nodes: [broken] }).ok).toBe(false)
    })

    it('still rejects a block without an id or position', () => {
      const { id: _id, ...noId } = video
      expect(parseStoredGraphStateInput({ ...DEFAULT_GRAPH_STATE, nodes: [noId] }).ok).toBe(false)
      expect(parseStoredGraphStateInput({ ...DEFAULT_GRAPH_STATE, nodes: [{ ...video, position: null }] }).ok).toBe(false)
    })

    it('known-only parsing (extend board, showcase) still rejects unknown blocks', () => {
      expect(parseGraphStateInput(saved).ok).toBe(false)
    })

    it('loads a Remove background block as a known block (ENG-1495)', () => {
      const cutout = {
        id: 'removeBgVideo-6',
        type: 'removeBgVideo',
        position: { x: 900, y: 400 },
        data: {
          kind: 'removeBgVideo',
          label: 'Remove background',
          text: '',
          status: 'idle',
          previewUrl: null,
          options: { removeBgSubject: 'person', removeBgQuality: 'high' },
        },
      }
      const { nodes, foreign } = deserializeGraphState({ version: 1, nodes: [prompt, cutout], edges: [] })
      expect(foreign.nodes).toEqual([])
      expect(nodes.find(node => node.id === 'removeBgVideo-6')?.data).toMatchObject({
        kind: 'removeBgVideo',
        options: { removeBgSubject: 'person', removeBgQuality: 'high' },
      })
    })

    it('loads a Topaz upscale block as a known block', () => {
      const upscale = {
        id: 'upscale-5',
        type: 'upscale',
        position: { x: 900, y: 140 },
        data: {
          kind: 'upscale',
          label: 'Topaz',
          text: '',
          status: 'idle',
          previewUrl: null,
          options: { topazModel: 'ast-2', topazCreativity: 0.2 },
        },
      }
      const graph = {
        version: 1,
        nodes: [prompt, upscale],
        edges: [
          { id: 'e-up', source: 'prompt-1', target: 'upscale-5', sourceHandle: 'text', targetHandle: 'video' },
        ],
      }
      const { nodes, edges, foreign } = deserializeGraphState(graph)
      expect(nodes.map(node => node.id)).toEqual(['prompt-1', 'upscale-5'])
      expect(edges.map(edge => edge.id)).toEqual(['e-up'])
      expect(foreign.nodes).toEqual([])
      expect(nodes.find(node => node.id === 'upscale-5')?.data.options).toMatchObject({
        topazModel: 'ast-2',
        topazCreativity: 0.2,
      })
      expect(parseStoredGraphStateInput(graph).ok).toBe(true)
    })
  })

  // ENG-1985 — the reframe prompt box allows 6000 characters, but every option was capped at 500,
  // so one long prompt made the whole project refuse to save.
  describe('long reframe prompts', () => {
    const reframe = (prompt: string, key = 'reframePrompt') => ({
      ...DEFAULT_GRAPH_STATE,
      nodes: [
        {
          id: 'reframe-1',
          type: 'reframe' as const,
          position: { x: 0, y: 0 },
          data: { ...createPowerNodeData('reframe'), options: { [key]: prompt } },
        },
      ],
    })

    it('saves a 6000-character reframe prompt', () => {
      const prompt = 'p'.repeat(REFRAME_PROMPT_MAX_CHARS)
      const stored = parseStoredGraphStateInput(reframe(prompt))
      expect(stored.ok).toBe(true)
      if (stored.ok) expect(stored.state.nodes[0]?.data.options).toEqual({ reframePrompt: prompt })
      const { nodes } = deserializeGraphState(reframe(prompt))
      expect(nodes[0]?.data.options.reframePrompt).toBe(prompt)
    })

    it('a prompt past its box limit, or another option past 500, is not a readable block', () => {
      expect(parseGraphStateInput(reframe('p'.repeat(REFRAME_PROMPT_MAX_CHARS + 1))).ok).toBe(false)
      expect(parseGraphStateInput(reframe('p'.repeat(501), 'reframeFollow')).ok).toBe(false)
      expect(parseGraphStateInput(reframe('p'.repeat(500), 'reframeFollow')).ok).toBe(true)
      // Still never deleted: it is kept verbatim on load and save.
      const { nodes, foreign } = deserializeGraphState(reframe('p'.repeat(501), 'reframeFollow'))
      expect(nodes).toEqual([])
      expect(foreign.nodes.map(node => node.id)).toEqual(['reframe-1'])
    })
  })
})
