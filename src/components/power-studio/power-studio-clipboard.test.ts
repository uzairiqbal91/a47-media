import { describe, expect, it } from 'vitest'
import { catalogEntriesForInputPort, createDataFromCatalogEntry, findCatalogEntry } from './power-studio-catalog'
import { buildClipboard, materializeClipboard } from './power-studio-clipboard'
import { NODE_OUTPUT_KIND, type PowerNodeKind } from './power-studio-graph'

describe('catalogEntriesForInputPort', () => {
  it('only offers text producers for a text input', () => {
    const entries = catalogEntriesForInputPort('text')
    expect(entries.length).toBeGreaterThan(0)
    expect(entries.every(e => NODE_OUTPUT_KIND[e.boxKind] === 'text')).toBe(true)
    expect(entries.some(e => e.id === 'tool-prompt')).toBe(true)
    expect(entries.some(e => e.boxKind === 'uploadImage')).toBe(false)
  })

  it('offers upload image and image gens for an image input', () => {
    const entries = catalogEntriesForInputPort('image')
    expect(entries.some(e => e.id === 'tool-upload-image')).toBe(true)
    expect(entries.some(e => e.boxKind === 'imageGen')).toBe(true)
    expect(entries.every(e => NODE_OUTPUT_KIND[e.boxKind] === 'image')).toBe(true)
  })

  it('offers upload video and video gens for a video input', () => {
    const entries = catalogEntriesForInputPort('video')
    expect(entries.some(e => e.id === 'tool-upload-video')).toBe(true)
    expect(entries.some(e => e.boxKind === 'videoGen')).toBe(true)
    expect(entries.every(e => NODE_OUTPUT_KIND[e.boxKind] === 'video')).toBe(true)
  })
})

describe('buildClipboard / materializeClipboard', () => {
  it('duplicates selected nodes and internal edges with new ids', () => {
    const prompt = findCatalogEntry('tool-prompt')!
    const image = findCatalogEntry('image-gpt-image-2.5-flare')!
    const nodes = [
      {
        id: 'prompt-1',
        type: 'prompt' as const,
        position: { x: 0, y: 0 },
        data: createDataFromCatalogEntry(prompt),
        selected: true,
      },
      {
        id: 'imageGen-1',
        type: 'imageGen' as const,
        position: { x: 200, y: 0 },
        data: createDataFromCatalogEntry(image),
        selected: true,
      },
      {
        id: 'other',
        type: 'prompt' as const,
        position: { x: 0, y: 200 },
        data: createDataFromCatalogEntry(prompt),
        selected: false,
      },
    ]
    const edges = [
      {
        id: 'e1',
        source: 'prompt-1',
        target: 'imageGen-1',
        sourceHandle: 'text',
        targetHandle: 'text',
      },
      {
        id: 'e2',
        source: 'other',
        target: 'imageGen-1',
        sourceHandle: 'text',
        targetHandle: 'text',
      },
    ]

    const clip = buildClipboard(nodes, edges, ['prompt-1', 'imageGen-1'])
    expect(clip?.nodes).toHaveLength(2)
    expect(clip?.edges).toHaveLength(1)

    let seq = 0
    const nextId = (kind: PowerNodeKind, taken: Set<string>) => {
      let id = ''
      do {
        seq += 1
        id = `${kind}-paste-${seq}`
      } while (taken.has(id))
      return id
    }

    const pasted = materializeClipboard(clip!, ['prompt-1', 'imageGen-1', 'other'], nextId)
    expect(pasted.nodes).toHaveLength(2)
    expect(pasted.nodes.every(n => n.selected)).toBe(true)
    expect(pasted.nodes.map(n => n.id)).not.toContain('prompt-1')
    expect(pasted.edges).toHaveLength(1)
    expect(pasted.edges[0]?.targetHandle).toBe('text')
    expect(pasted.nodes[0]?.position.x).toBe(48)
  })
})
