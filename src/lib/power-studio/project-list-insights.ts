/**
 * Compact canvas snapshot for the Power Studio project grid.
 * Layout + wires + media thumbs from persisted graph_state (not a full screenshot).
 */

import { studioDurablePointer } from '@/lib/storage/studio-signed-playback'

export type ProjectPreviewNodeKind =
  | 'prompt'
  | 'uploadImage'
  | 'uploadVideo'
  | 'imageGen'
  | 'videoGen'
  | 'upscale'
  | 'reframe'
  | 'removeBgImage'
  | 'removeBgVideo'
  | 'unknown'

export type ProjectPreviewNode = {
  id: string
  kind: ProjectPreviewNodeKind
  label: string
  /** Start of the prompt on prompt blocks, so the thumbnail reads like the board. */
  text: string
  x: number
  y: number
  previewUrl: string | null
  previewKind: 'image' | 'video' | null
}

export type ProjectPreviewEdge = {
  id: string
  source: string
  target: string
}

export type ProjectListInsights = {
  nodes: ProjectPreviewNode[]
  edges: ProjectPreviewEdge[]
  cubeCount: number
  /** Flat list of media URLs for resign-previews. */
  coverUrls: string[]
}

const MAX_PREVIEW_NODES = 24
const MAX_PREVIEW_TEXT = 140
const MAX_PREVIEW_EDGES = 40
const KINDS = new Set<ProjectPreviewNodeKind>([
  'prompt',
  'uploadImage',
  'uploadVideo',
  'imageGen',
  'videoGen',
  'upscale',
  'reframe',
  'removeBgImage',
  'removeBgVideo',
])

function isHttpUrl(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim())
}

function previewKindFor(kind: ProjectPreviewNodeKind, url: string | null): 'image' | 'video' | null {
  if (!url) return null
  if (kind === 'videoGen' || kind === 'uploadVideo' || kind === 'upscale' || kind === 'reframe' || kind === 'removeBgVideo') return 'video'
  const path = (url.split('?')[0] ?? url).toLowerCase()
  if (/\.(mp4|mov|webm|m4v)$/.test(path)) return 'video'
  return 'image'
}

function durableCoverUrl(url: string): string {
  try {
    return studioDurablePointer(url.trim())
  } catch {
    return url.trim()
  }
}

function firstPreviewUrl(data: Record<string, unknown>): string | null {
  const versions = Array.isArray(data.outputVersions) ? data.outputVersions : []
  for (const version of versions) {
    if (version && typeof version === 'object' && isHttpUrl((version as { url?: unknown }).url)) {
      return durableCoverUrl((version as { url: string }).url)
    }
  }
  if (isHttpUrl(data.previewUrl)) return durableCoverUrl(data.previewUrl)
  return null
}

export function extractProjectListInsights(graphState: unknown): ProjectListInsights {
  const rawNodes = Array.isArray((graphState as { nodes?: unknown })?.nodes)
    ? ((graphState as { nodes: unknown[] }).nodes)
    : []
  const rawEdges = Array.isArray((graphState as { edges?: unknown })?.edges)
    ? ((graphState as { edges: unknown[] }).edges)
    : []

  const nodes: ProjectPreviewNode[] = []
  const coverUrls: string[] = []

  for (const raw of rawNodes) {
    if (nodes.length >= MAX_PREVIEW_NODES) break
    if (!raw || typeof raw !== 'object') continue
    const node = raw as {
      id?: unknown
      position?: { x?: unknown; y?: unknown }
      data?: Record<string, unknown>
    }
    if (typeof node.id !== 'string' || !node.id) continue
    const x = typeof node.position?.x === 'number' && Number.isFinite(node.position.x) ? node.position.x : 0
    const y = typeof node.position?.y === 'number' && Number.isFinite(node.position.y) ? node.position.y : 0
    const data = node.data && typeof node.data === 'object' ? node.data : {}
    const kindRaw = data.kind
    const kind: ProjectPreviewNodeKind =
      typeof kindRaw === 'string' && KINDS.has(kindRaw as ProjectPreviewNodeKind)
        ? (kindRaw as ProjectPreviewNodeKind)
        : 'unknown'
    const label =
      typeof data.label === 'string' && data.label.trim()
        ? data.label.trim().slice(0, 40)
        : kind === 'prompt'
          ? 'Prompt'
          : 'Cube'
    const text =
      kind === 'prompt' && typeof data.text === 'string'
        ? data.text.trim().replace(/\s+/g, ' ').slice(0, MAX_PREVIEW_TEXT)
        : ''
    const previewUrl = firstPreviewUrl(data)
    if (previewUrl && !coverUrls.includes(previewUrl) && coverUrls.length < MAX_PREVIEW_NODES) {
      coverUrls.push(previewUrl)
    }
    nodes.push({
      id: node.id.slice(0, 80),
      kind,
      label,
      text,
      x,
      y,
      previewUrl,
      previewKind: previewKindFor(kind, previewUrl),
    })
  }

  const nodeIds = new Set(nodes.map(node => node.id))
  const edges: ProjectPreviewEdge[] = []
  for (const raw of rawEdges) {
    if (edges.length >= MAX_PREVIEW_EDGES) break
    if (!raw || typeof raw !== 'object') continue
    const edge = raw as { id?: unknown; source?: unknown; target?: unknown }
    if (typeof edge.source !== 'string' || typeof edge.target !== 'string') continue
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue
    edges.push({
      id: typeof edge.id === 'string' && edge.id ? edge.id.slice(0, 80) : `${edge.source}-${edge.target}`,
      source: edge.source,
      target: edge.target,
    })
  }

  return {
    nodes,
    edges,
    cubeCount: rawNodes.length,
    coverUrls,
  }
}
