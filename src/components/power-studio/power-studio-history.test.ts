import { describe, expect, it } from 'vitest'
import type { Edge } from '@xyflow/react'
import { createPowerNodeData, type PowerStudioNode } from './power-studio-graph'
import { holdsPaidWork, layoutKey, restoreLayout } from './power-studio-history'

function block(id: string, x = 0, data = createPowerNodeData('imageGen', 'Image')): PowerStudioNode {
  return { id, type: 'imageGen', position: { x, y: 0 }, data }
}

const wire: Edge = { id: 'w', source: 'a', target: 'b', sourceHandle: 'image', targetHandle: 'reference' }

describe('layoutKey', () => {
  it('ignores selection and block data, but not moves or wires', () => {
    const base = layoutKey([block('a'), block('b')], [wire])
    expect(layoutKey([{ ...block('a'), selected: true }, block('b')], [wire])).toBe(base)
    expect(layoutKey([block('a', 0, { ...createPowerNodeData('imageGen', 'Image'), status: 'done' }), block('b')], [wire])).toBe(base)
    expect(layoutKey([block('a', 40), block('b')], [wire])).not.toBe(base)
    expect(layoutKey([block('a'), block('b')], [])).not.toBe(base)
  })
})

describe('restoreLayout', () => {
  it('moves blocks back but keeps their newest data', () => {
    const done = { ...createPowerNodeData('imageGen', 'Image'), status: 'done' as const, generationId: 'g1' }
    const next = restoreLayout({ nodes: [block('a', 0)], edges: [] }, { nodes: [block('a', 80, done)], edges: [] })
    expect(next.nodes[0]?.position.x).toBe(0)
    expect(next.nodes[0]?.data.generationId).toBe('g1')
  })

  it('brings back a deleted block with its wires', () => {
    const next = restoreLayout({ nodes: [block('a'), block('b')], edges: [wire] }, { nodes: [block('a')], edges: [] })
    expect(next.nodes.map(node => node.id)).toEqual(['a', 'b'])
    expect(next.edges).toEqual([wire])
  })

  it('never removes a block that is running or holds a take', () => {
    const running = block('b', 0, { ...createPowerNodeData('imageGen', 'Image'), status: 'running' })
    const next = restoreLayout({ nodes: [block('a')], edges: [] }, { nodes: [block('a'), running], edges: [wire] })
    expect(next.nodes.map(node => node.id)).toEqual(['a', 'b'])
    expect(next.edges).toEqual([wire])
  })

  it('removes a block added since, when it holds no paid work', () => {
    const next = restoreLayout({ nodes: [block('a')], edges: [] }, { nodes: [block('a'), block('b')], edges: [wire] })
    expect(next.nodes.map(node => node.id)).toEqual(['a'])
    expect(next.edges).toEqual([])
  })
})

describe('holdsPaidWork', () => {
  const finished = { ...createPowerNodeData('imageGen', 'Image'), status: 'done' as const, generationId: 'g1' }

  it('is false for a fresh block', () => {
    expect(holdsPaidWork(createPowerNodeData('imageGen', 'Image'), { nodes: [], edges: [] })).toBe(false)
  })

  it('is true for a take no other block holds', () => {
    expect(holdsPaidWork(finished, { nodes: [block('a')], edges: [] })).toBe(true)
  })

  it('is false for a pasted copy whose take the original still shows', () => {
    expect(holdsPaidWork(finished, { nodes: [block('a', 0, finished)], edges: [] })).toBe(false)
  })
})
