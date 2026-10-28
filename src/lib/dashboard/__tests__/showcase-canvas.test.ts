import { describe, expect, it } from 'vitest'
import { parseGraphStateInput } from '@/lib/power-studio/graph-state'
import { buildShowcaseCanvasGraph } from '../showcase-canvas'

describe('showcase canvas', () => {
  it('wires our sheet and extra pictures into an empty Seedance 2.5 reference board', () => {
    const graph = buildShowcaseCanvasGraph({
      prompt: 'The person matches our sheet',
      sheetUrl: 'https://cdn.example/sheet.png',
      extraUrls: ['https://cdn.example/extra.webp', 'https://cdn.example/their-clip.mp4', 'http://cdn.example/nope.png'],
      ratio: '9:16',
      duration: 9,
      generateAudio: true,
    })
    const parsed = parseGraphStateInput(graph)
    expect(parsed.ok).toBe(true)
    expect(graph.nodes.some((node) => node.data.kind === 'imageGen' || node.data.kind === 'uploadVideo')).toBe(false)
    const video = graph.nodes.find((node) => node.id === 'video-showcase')
    expect(video?.data.catalogId).toBe('video-seedance-2-5')
    expect(video?.data.previewUrl).toBeNull()
    expect(video?.data.status).toBe('idle')
    expect(video?.data.referenceSlotCount).toBe(2)
    expect(video?.data.options).toMatchObject({ resolution: '480p', duration: 9, ratio: '9:16', quantity: 1, generateAudio: true })
    const sheet = graph.nodes.find((node) => node.id === 'upload-sheet')
    expect(sheet?.data.previewUrl).toBe('https://cdn.example/sheet.png')
    expect(sheet?.data.status).toBe('done')
    expect(graph.edges.map((edge) => [edge.sourceHandle, edge.targetHandle])).toEqual([
      ['text', 'text'],
      ['image', 'ref-1'],
      ['image', 'ref-2'],
    ])
  })

  it('creates only one upload image node when no extras are present', () => {
    const graph = buildShowcaseCanvasGraph({
      prompt: 'Scene',
      sheetUrl: 'https://cdn.example/sheet.png',
      extraUrls: [],
      ratio: '9:16',
      duration: 9,
      generateAudio: true,
    })
    const uploads = graph.nodes.filter((node) => node.data.kind === 'uploadImage')
    expect(uploads).toHaveLength(1)
    expect(uploads[0].id).toBe('upload-sheet')
    expect(uploads[0].data.label).toBe('Character sheet')
    expect(graph.edges).toHaveLength(2)
  })

  it('leaves an empty image slot wired to Seedance when the post has no reference image', () => {
    const graph = buildShowcaseCanvasGraph({
      prompt: 'An original five-member group on a stadium stage',
      sheetUrl: null,
      extraUrls: ['https://cdn.example/ignored.png'],
      ratio: '9:16',
      duration: 15,
      generateAudio: true,
    })
    expect(parseGraphStateInput(graph).ok).toBe(true)
    const uploads = graph.nodes.filter((node) => node.data.kind === 'uploadImage')
    expect(uploads).toHaveLength(1)
    expect(uploads[0].id).toBe('upload-sheet')
    expect(uploads[0].data.label).toBe('Your character image')
    expect(uploads[0].data.previewUrl ?? null).toBeNull()
    expect(uploads[0].data.status).not.toBe('done')
    const prompt = graph.nodes.find((node) => node.id === 'prompt-showcase')
    expect(prompt?.data.text).toBe('An original five-member group on a stadium stage')
    const video = graph.nodes.find((node) => node.id === 'video-showcase')
    expect(video?.data.referenceSlotCount).toBe(1)
    expect(video?.data.options).toMatchObject({ resolution: '480p', duration: 15, ratio: '9:16', generateAudio: true })
    expect(graph.edges.map((edge) => [edge.source, edge.targetHandle])).toEqual([
      ['prompt-showcase', 'text'],
      ['upload-sheet', 'ref-1'],
    ])
  })

  it('refuses a sheet that is not our stored image', () => {
    expect(() => buildShowcaseCanvasGraph({
      prompt: 'scene',
      sheetUrl: 'https://cdn.example/clip.mp4',
      extraUrls: [],
      ratio: null,
      duration: null,
      generateAudio: false,
    })).toThrow(/character sheet/i)
  })
})
