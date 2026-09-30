/**
 * Shared prompt-chat helpers (safe for API + client).
 */

import type { Edge } from '@xyflow/react'
import { DEFAULT_VIDEO_MODEL_ID } from '@/lib/ai/ai-video-models'
import {
  isReferenceHandle,
  NODE_OUTPUT_KIND,
  parseReferenceSlot,
  type PowerNodeKind,
} from '@/components/power-studio/power-studio-graph'

export type PromptChatRole = 'user' | 'assistant'

export type PromptChatMessage = {
  role: PromptChatRole
  content: string
}

/** One wired media asset on the downstream gen cube, ordered for @Image / @Video tokens. */
export type PromptChatReference = {
  /** Seedance-style token, e.g. `@Image 1` or `@Video 1` */
  token: string
  kind: 'image' | 'video'
  label: string
  /** Durable or signed preview URL when available (not blob:) */
  previewUrl: string | null
}

export type PromptChatTarget = {
  kind: 'image' | 'video'
  modelId: string
  /** Media wired into the gen cube the Prompt feeds (Reference slots / Image / Video). */
  references: PromptChatReference[]
}

type GraphNode = {
  id: string
  data: {
    kind: string
    modelId: string | null
    label?: string
    previewUrl?: string | null
  }
}

function mediaHandleSortKey(handle: string | null | undefined): number {
  if (handle === 'image') return 1
  if (handle === 'video') return 2
  const slot = parseReferenceSlot(handle)
  if (slot != null) return 10 + slot
  return 999
}

/**
 * Collect image/video sources wired into a gen cube, in Reference-slot order.
 * Assigns separate `@Image N` / `@Video N` counters (Seedance multimodal convention).
 */
export function collectPromptChatReferences(
  genNodeId: string,
  nodes: GraphNode[],
  edges: Edge[],
): PromptChatReference[] {
  const mediaEdges = edges
    .filter(edge => {
      if (edge.target !== genNodeId) return false
      const handle = edge.targetHandle
      return handle === 'image' || handle === 'video' || isReferenceHandle(handle)
    })
    .sort((a, b) => mediaHandleSortKey(a.targetHandle) - mediaHandleSortKey(b.targetHandle))

  const out: PromptChatReference[] = []
  let imageN = 0
  let videoN = 0

  for (const edge of mediaEdges) {
    const source = nodes.find(node => node.id === edge.source)
    if (!source) continue
    const outKind = NODE_OUTPUT_KIND[source.data.kind as PowerNodeKind]
    if (outKind !== 'image' && outKind !== 'video') continue

    if (outKind === 'image') imageN += 1
    else videoN += 1

    const rawUrl = source.data.previewUrl?.trim() ?? null
    const previewUrl = rawUrl && !rawUrl.startsWith('blob:') ? rawUrl : null
    const label =
      (typeof source.data.label === 'string' && source.data.label.trim()) ||
      (outKind === 'image' ? `Image reference ${imageN}` : `Video reference ${videoN}`)

    out.push({
      token: outKind === 'image' ? `@Image ${imageN}` : `@Video ${videoN}`,
      kind: outKind,
      label,
      previewUrl,
    })
  }

  return out
}

/** Resolve downstream gen cube for chat system context (+ its wired references). */
export function resolvePromptChatTarget(
  promptNodeId: string,
  nodes: GraphNode[],
  edges: Edge[],
): PromptChatTarget {
  const outgoing = edges.filter(edge => edge.source === promptNodeId && edge.sourceHandle === 'text')
  for (const edge of outgoing) {
    const target = nodes.find(node => node.id === edge.target)
    if (!target) continue
    if (target.data.kind === 'imageGen' && target.data.modelId) {
      return {
        kind: 'image',
        modelId: target.data.modelId,
        references: collectPromptChatReferences(target.id, nodes, edges),
      }
    }
    if (target.data.kind === 'videoGen' && target.data.modelId) {
      return {
        kind: 'video',
        modelId: target.data.modelId,
        references: collectPromptChatReferences(target.id, nodes, edges),
      }
    }
  }
  for (const edge of outgoing) {
    const target = nodes.find(node => node.id === edge.target)
    if (target?.data.kind === 'imageGen') {
      return {
        kind: 'image',
        modelId: 'auto',
        references: collectPromptChatReferences(target.id, nodes, edges),
      }
    }
    if (target?.data.kind === 'videoGen') {
      return {
        kind: 'video',
        modelId: DEFAULT_VIDEO_MODEL_ID,
        references: collectPromptChatReferences(target.id, nodes, edges),
      }
    }
  }
  return { kind: 'image', modelId: 'auto', references: [] }
}

/**
 * Pull a ready prompt from an assistant turn.
 * Looks for the last `PROMPT:` marker (case-insensitive). Strips trailing coaching
 * that models sometimes append after the trailer despite instructions.
 */
export function extractSuggestedPrompt(assistantText: string): string | null {
  const match = assistantText.match(/(?:^|\n)\s*PROMPT:\s*\n?([\s\S]*)$/i)
  if (!match?.[1]) return null
  let body = match[1].trim()
  if (!body) return null
  body = body.replace(/^```(?:prompt|text)?\n?/i, '').replace(/\n?```$/i, '').trim()
  // Cut off post-trailer Q&A / tip sections if the model ignored "nothing after PROMPT:".
  const trailingCoach = body.search(
    /\n\n(?:A few things|Would you like|Let me know|Do you want|Questions?:|I assumed|Anything else)/i,
  )
  if (trailingCoach >= 0) body = body.slice(0, trailingCoach).trim()
  return body || null
}
