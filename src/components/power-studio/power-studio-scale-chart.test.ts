import { describe, expect, it } from 'vitest'
import type { Edge } from '@xyflow/react'
import { createDataFromCatalogEntry, findCatalogEntry } from './power-studio-catalog'
import { createPowerNodeData, type PowerNodeData } from './power-studio-graph'
import { runRequirementsFor } from './power-studio-run-requirements'
import { findScaleChartHint, wireScaleChart } from './power-studio-scale-chart'

const block = (id: string, data: Partial<PowerNodeData> & Pick<PowerNodeData, 'kind'>) => ({
  id,
  data: { ...createPowerNodeData(data.kind), ...data },
})
const wire = (source: string, target: string, targetHandle: string): Edge => ({
  id: `${source}-${target}-${targetHandle}`,
  source,
  target,
  sourceHandle: 'image',
  targetHandle,
})

const video = block('video', { ...createDataFromCatalogEntry(findCatalogEntry('video-seedance-2-5')!), referenceSlotCount: 2 })
const person = block('person', { kind: 'uploadImage' })
const product = block('product', { kind: 'uploadImage', options: { heightCm: 7.3, sizeSource: 'photo' } })
const chart = block('chart', createDataFromCatalogEntry(findCatalogEntry('image-scale-chart')!))
const directEdges = [wire('person', 'video', 'ref-1'), wire('product', 'video', 'ref-2')]

describe('Scale chart block', () => {
  it('is in the Image tab under Keep it consistent, on GPT Image 2.5 Sunburst', () => {
    expect(findCatalogEntry('image-scale-chart')).toMatchObject({ category: 'image', group: 'consistent', modelId: 'gpt-image-2.5-sunburst' })
  })

  it('takes a Person and a Product, both required, and no prompt', () => {
    const inputs = runRequirementsFor(chart.data).inputs
    expect(inputs.map(port => [port.id, port.label, port.need])).toEqual([
      ['ref-1', 'Person', 'required'],
      ['ref-2', 'Product', 'required'],
    ])
  })
})

describe('findScaleChartHint', () => {
  it('shows when a product photo is wired straight into a video block', () => {
    expect(findScaleChartHint([video, person, product], directEdges)).toEqual({ productId: 'product', videoId: 'video', handle: 'ref-2' })
  })

  it('does not show for a plain upload, a video that has a chart, or once dismissed', () => {
    const plain = block('product', { kind: 'uploadImage' })
    expect(findScaleChartHint([video, person, plain], directEdges)).toBeNull()
    expect(findScaleChartHint([video, person, product, chart], [...directEdges, wire('chart', 'video', 'ref-3')])).toBeNull()
    const dismissed = block('product', { kind: 'uploadImage', options: { heightCm: 7.3, scaleChartHintDismissed: true } })
    expect(findScaleChartHint([video, person, dismissed], directEdges)).toBeNull()
  })
})

describe('wireScaleChart', () => {
  it('puts the chart in the product’s slot and moves the product to a new last slot', () => {
    const hint = findScaleChartHint([video, person, product], directEdges)!
    const wired = wireScaleChart(hint, 'chart', [video, person, product, chart], directEdges)
    expect(wired.videoSlotCount).toBe(3)
    expect(wired.edges.map(edge => `${edge.source}→${edge.target}:${edge.targetHandle}`).sort()).toEqual([
      'chart→video:ref-2',
      'person→chart:ref-1',
      'person→video:ref-1',
      'product→chart:ref-2',
      'product→video:ref-3',
    ])
    expect(findScaleChartHint([video, person, product, chart], wired.edges)).toBeNull()
  })
})
