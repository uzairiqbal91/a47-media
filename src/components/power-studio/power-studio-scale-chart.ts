/**
 * ENG-1191 — canvas side of the Scale chart: which product feeds a chart, and the hint that offers one
 * when a product photo is wired straight into a video block.
 */

import type { Edge } from '@xyflow/react'
import { productSizeFromOptions } from '@/lib/studio/product-size'
import { isScaleChartData } from './power-studio-catalog'
import {
  isReferenceHandle,
  NODE_OUTPUT_KIND,
  parseReferenceSlot,
  referenceHandleId,
  type PowerNodeData,
  type PowerNodeOptionValue,
} from './power-studio-graph'

type GraphNode = { id: string; data: PowerNodeData }

/** Scale chart slots: the person (or Character lock) in Reference 1, the product in Reference 2. */
export const SCALE_CHART_PERSON_HANDLE = referenceHandleId(1)
export const SCALE_CHART_PRODUCT_HANDLE = referenceHandleId(2)

/** Product block option set when the user dismisses the hint for it. */
export const SCALE_CHART_HINT_DISMISSED = 'scaleChartHintDismissed'

function sourceOn(nodeId: string, nodes: GraphNode[], edges: Edge[], handle: string): GraphNode | null {
  const edge = edges.find(item => item.target === nodeId && item.targetHandle === handle)
  return edge ? nodes.find(node => node.id === edge.source) ?? null : null
}

/** Options on the block wired into the chart's Product slot, where ENG-1188 saved its size. */
export function scaleChartProductOptions(
  chartId: string,
  nodes: GraphNode[],
  edges: Edge[],
): Record<string, PowerNodeOptionValue> | undefined {
  return sourceOn(chartId, nodes, edges, SCALE_CHART_PRODUCT_HANDLE)?.data.options
}

/** A product photo: the UGC template's product block, or any upload with a saved real size. */
function isProductPhoto(node: GraphNode): boolean {
  if (node.data.kind !== 'uploadImage') return false
  return node.id === 'uploadImage-product' || productSizeFromOptions(node.data.options) !== null
}

export type ScaleChartHint = {
  productId: string
  videoId: string
  /** The video handle the product is wired into now. The chart takes it over. */
  handle: string
}

/** The first product photo wired straight into a video block that has no Scale chart yet. */
export function findScaleChartHint(nodes: GraphNode[], edges: Edge[]): ScaleChartHint | null {
  for (const edge of edges) {
    if (!isReferenceHandle(edge.targetHandle) && edge.targetHandle !== 'image') continue
    const product = nodes.find(node => node.id === edge.source)
    const video = nodes.find(node => node.id === edge.target)
    if (!product || !video || video.data.kind !== 'videoGen') continue
    if (!isProductPhoto(product) || product.data.options[SCALE_CHART_HINT_DISMISSED] === true) continue
    const hasChart = edges.some(other => {
      if (other.target !== video.id) return false
      const source = nodes.find(node => node.id === other.source)
      return source ? isScaleChartData(source.data) : false
    })
    if (!hasChart) return { productId: product.id, videoId: video.id, handle: edge.targetHandle! }
  }
  return null
}

/**
 * Wire a new chart in: product → chart Product, the video's other picture (the person) → chart
 * Person, chart → the product's old video slot, and the product moves to a new last slot so the
 * video still sees its packaging. Returns the new edges and the video's new slot count.
 */
export function wireScaleChart(
  hint: ScaleChartHint,
  chartId: string,
  nodes: GraphNode[],
  edges: Edge[],
): { edges: Edge[]; videoSlotCount: number } {
  const video = nodes.find(node => node.id === hint.videoId)
  const intoVideo = edges.filter(edge => edge.target === hint.videoId)
  const person = intoVideo.find(edge => {
    if (edge.source === hint.productId || !isReferenceHandle(edge.targetHandle)) return false
    const source = nodes.find(node => node.id === edge.source)
    return source ? NODE_OUTPUT_KIND[source.data.kind] === 'image' : false
  })
  const usedSlots = intoVideo.map(edge => parseReferenceSlot(edge.targetHandle) ?? 0)
  const lastSlot = Math.max(video?.data.referenceSlotCount ?? 0, ...usedSlots)
  const productSlot = isReferenceHandle(hint.handle) ? referenceHandleId(lastSlot + 1) : null

  const wire = (source: string, target: string, targetHandle: string): Edge => ({
    id: `e-${source}-${target}-${targetHandle}`,
    source,
    target,
    sourceHandle: 'image',
    targetHandle,
  })
  const kept = edges.filter(edge => !(edge.source === hint.productId && edge.target === hint.videoId))
  return {
    edges: [
      ...kept,
      wire(hint.productId, chartId, SCALE_CHART_PRODUCT_HANDLE),
      ...(person ? [wire(person.source, chartId, SCALE_CHART_PERSON_HANDLE)] : []),
      wire(chartId, hint.videoId, hint.handle),
      ...(productSlot ? [wire(hint.productId, hint.videoId, productSlot)] : []),
    ],
    videoSlotCount: productSlot ? lastSlot + 1 : lastSlot,
  }
}
