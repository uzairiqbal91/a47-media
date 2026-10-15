import { describe, expect, it } from 'vitest'
import { extractProjectListInsights } from './project-list-insights'

describe('extractProjectListInsights', () => {
  it('returns an empty preview for an empty or invalid graph', () => {
    expect(extractProjectListInsights(null)).toEqual({
      nodes: [],
      edges: [],
      cubeCount: 0,
      coverUrls: [],
    })
    expect(extractProjectListInsights({ nodes: [], edges: [] })).toEqual({
      nodes: [],
      edges: [],
      cubeCount: 0,
      coverUrls: [],
    })
  })

  it('keeps node positions, wires, and media for a canvas miniature', () => {
    const insights = extractProjectListInsights({
      nodes: [
        {
          id: 'prompt-1',
          position: { x: 0, y: 40 },
          data: { kind: 'prompt', label: 'Script', text: '  A car leaves\n the pit lane  ', previewUrl: null },
        },
        {
          id: 'imageGen-1',
          position: { x: 280, y: 0 },
          data: {
            kind: 'imageGen',
            label: 'GPT Image 2',
            previewUrl: 'https://cdn/a.png',
            outputVersions: [{ generationId: '1', url: 'https://cdn/a.png' }],
          },
        },
        {
          id: 'videoGen-1',
          position: { x: 560, y: 80 },
          data: {
            kind: 'videoGen',
            label: 'Seedance 2.5',
            previewUrl: 'https://cdn/b.mp4',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'prompt-1', target: 'imageGen-1' },
        { id: 'e2', source: 'imageGen-1', target: 'videoGen-1' },
        { id: 'e-orphan', source: 'missing', target: 'videoGen-1' },
      ],
    })

    expect(insights.cubeCount).toBe(3)
    expect(insights.nodes).toEqual([
      {
        id: 'prompt-1',
        kind: 'prompt',
        label: 'Script',
        text: 'A car leaves the pit lane',
        x: 0,
        y: 40,
        previewUrl: null,
        previewKind: null,
      },
      {
        id: 'imageGen-1',
        kind: 'imageGen',
        label: 'GPT Image 2',
        text: '',
        x: 280,
        y: 0,
        previewUrl: 'https://cdn/a.png',
        previewKind: 'image',
      },
      {
        id: 'videoGen-1',
        kind: 'videoGen',
        label: 'Seedance 2.5',
        text: '',
        x: 560,
        y: 80,
        previewUrl: 'https://cdn/b.mp4',
        previewKind: 'video',
      },
    ])
    expect(insights.edges).toEqual([
      { id: 'e1', source: 'prompt-1', target: 'imageGen-1' },
      { id: 'e2', source: 'imageGen-1', target: 'videoGen-1' },
    ])
    expect(insights.coverUrls).toEqual(['https://cdn/a.png', 'https://cdn/b.mp4'])
  })

  it('keeps a short prompt on prompt blocks only', () => {
    const long = 'word '.repeat(80)
    const insights = extractProjectListInsights({
      nodes: [
        { id: 'prompt-1', position: { x: 0, y: 0 }, data: { kind: 'prompt', label: 'Script', text: long } },
        { id: 'videoGen-1', position: { x: 300, y: 0 }, data: { kind: 'videoGen', label: 'Seedance', text: 'Slow push-in' } },
      ],
      edges: [],
    })

    expect(insights.nodes[0].text).toHaveLength(140)
    expect(insights.nodes[1].text).toBe('')
  })
})
