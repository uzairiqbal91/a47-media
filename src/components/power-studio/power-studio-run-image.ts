/**
 * Resolve graph inputs and POST /api/v1/ai-images for an imageGen cube.
 */

import {
  isGptImageModelId,
  isImageModelId,
  maxReferenceImagesFor,
  type GptImage2Quality,
  type GptImage2Size,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import type { Edge } from '@xyflow/react'
import {
  isReferenceHandle,
  NODE_OUTPUT_KIND,
  type PowerNodeData,
  type PowerNodeKind,
} from './power-studio-graph'

export type PowerStudioImageNode = {
  id: string
  data: PowerNodeData
}

export type ResolvedImageRun = {
  prompt: string
  model: ImageModelId
  quality: GptImage2Quality
  gpt_size: GptImage2Size
  size: string
  reference_image_urls: string[]
}

export type ResolveImageRunError =
  | { code: 'not_image_gen' }
  | { code: 'no_model' }
  | { code: 'no_prompt' }
  | { code: 'blob_reference' }
  | { code: 'too_many_refs'; max: number }

/** Prompt from the cube’s own text, else the wired text source. */
export function resolvePromptForNode(
  nodeId: string,
  nodes: PowerStudioImageNode[],
  edges: Edge[],
): string {
  const self = nodes.find(node => node.id === nodeId)
  const own = self?.data.text?.trim() ?? ''
  if (own) return own

  const textEdge = edges.find(edge => edge.target === nodeId && edge.targetHandle === 'text')
  if (!textEdge) return ''
  const source = nodes.find(node => node.id === textEdge.source)
  return source?.data.text?.trim() ?? ''
}

/** Durable image URLs wired into Image / Reference ports (upload / prior gens). */
export function resolveImageRefsForNode(
  nodeId: string,
  nodes: PowerStudioImageNode[],
  edges: Edge[],
): string[] {
  const urls: string[] = []
  for (const edge of edges) {
    if (edge.target !== nodeId) continue
    const handle = edge.targetHandle
    if (handle !== 'image' && !isReferenceHandle(handle)) continue
    const source = nodes.find(node => node.id === edge.source)
    if (!source) continue
    const out = NODE_OUTPUT_KIND[source.data.kind as PowerNodeKind]
    if (out !== 'image') continue
    const url = source.data.previewUrl?.trim()
    if (url) urls.push(url)
  }
  return urls
}

export function resolveImageRunRequest(
  nodeId: string,
  nodes: PowerStudioImageNode[],
  edges: Edge[],
): { ok: true; request: ResolvedImageRun } | { ok: false; error: ResolveImageRunError } {
  const node = nodes.find(n => n.id === nodeId)
  if (!node || node.data.kind !== 'imageGen') return { ok: false, error: { code: 'not_image_gen' } }

  const modelId = node.data.modelId
  if (!modelId || !isImageModelId(modelId)) return { ok: false, error: { code: 'no_model' } }

  const prompt = resolvePromptForNode(nodeId, nodes, edges)
  if (!prompt) return { ok: false, error: { code: 'no_prompt' } }

  const refs = resolveImageRefsForNode(nodeId, nodes, edges)
  if (refs.some(url => url.startsWith('blob:'))) {
    return { ok: false, error: { code: 'blob_reference' } }
  }

  const maxRefs = maxReferenceImagesFor(modelId)
  if (refs.length > maxRefs) {
    return { ok: false, error: { code: 'too_many_refs', max: maxRefs } }
  }

  const usesAspect = isGptImageModelId(modelId) || modelId === 'nano-banana-pro' || modelId === 'nano-banana-flash'
  const qualityRaw = typeof node.data.options.quality === 'string' ? node.data.options.quality : 'medium'
  const sizeRaw = typeof node.data.options.size === 'string' ? node.data.options.size : '1:1'
  const quality = (['low', 'medium', 'high'].includes(qualityRaw) ? qualityRaw : 'medium') as GptImage2Quality
  const gpt_size = (['1:1', '9:16', '16:9'].includes(sizeRaw) ? sizeRaw : '1:1') as GptImage2Size

  return {
    ok: true,
    request: {
      prompt,
      model: modelId,
      quality,
      gpt_size,
      size: usesAspect ? gpt_size : '2K',
      reference_image_urls: refs,
    },
  }
}

export function imageRunErrorMessage(error: ResolveImageRunError): string {
  switch (error.code) {
    case 'not_image_gen':
      return 'Select an image model cube to run.'
    case 'no_model':
      return 'This cube has no image model.'
    case 'no_prompt':
      return 'Add prompt text on the cube or wire a Prompt box into Text.'
    case 'blob_reference':
      return 'Wait for the uploaded image to finish storing, then run again.'
    case 'too_many_refs':
      return `Too many reference images (max ${error.max}).`
    default:
      return 'Cannot run this image cube.'
  }
}

export type ImageGenerationApiResult = {
  id: string
  status: 'completed' | 'failed' | string
  image_url?: string | null
  error_message?: string | null
}

export type RunImageGenerationResult =
  | { ok: true; imageUrl: string; generationId: string }
  | { ok: false; message: string; code?: 'insufficient_credits'; required?: number }

/** POST /api/v1/ai-images for one Power Studio image cube. */
export async function runImageGeneration(
  request: ResolvedImageRun,
  fetchImpl: typeof fetch = fetch,
): Promise<RunImageGenerationResult> {
  try {
    const res = await fetchImpl('/api/v1/ai-images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: request.prompt,
        model: request.model,
        quality: request.quality,
        gpt_size: request.gpt_size,
        size: request.size,
        count: 1,
        watermark: false,
        client_source: 'power-studio',
        reference_image_urls: request.reference_image_urls.length
          ? request.reference_image_urls
          : undefined,
      }),
    })

    const body = (await res.json().catch(() => ({}))) as {
      error?: string
      images?: ImageGenerationApiResult[]
    }

    if (!res.ok) {
      if (res.status === 402) {
        return { ok: false, message: body.error || 'Insufficient credits', code: 'insufficient_credits' }
      }
      return { ok: false, message: body.error || 'Image generation failed' }
    }

    const first = body.images?.[0]
    if (!first) {
      return { ok: false, message: 'No image returned' }
    }
    if (first.status !== 'completed' || !first.image_url) {
      return { ok: false, message: first.error_message || 'Image generation failed' }
    }

    return { ok: true, imageUrl: first.image_url, generationId: first.id }
  } catch {
    return { ok: false, message: 'Image generation failed' }
  }
}

/** Upload a local file so it can be used as an AI Images reference. */
export async function uploadImageReference(
  file: File,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  try {
    const form = new FormData()
    form.append('file', file)
    const res = await fetchImpl('/api/v1/ai-images/upload-reference', {
      method: 'POST',
      body: form,
    })
    const body = (await res.json().catch(() => ({}))) as { error?: string; url?: string }
    if (!res.ok || !body.url) {
      return { ok: false, message: body.error || 'Upload failed' }
    }
    return { ok: true, url: body.url }
  } catch {
    return { ok: false, message: 'Upload failed' }
  }
}
