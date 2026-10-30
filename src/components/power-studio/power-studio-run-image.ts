/**
 * Resolve graph inputs and POST /api/v1/ai-images for an imageGen cube.
 */

import {
  isGptImageModelId,
  isImageModelId,
  maxBatchFor,
  maxReferenceImagesFor,
  type GptImage2Quality,
  type GptImage2Size,
  type ImageModelId,
} from '@/lib/ai/ai-image-models'
import {
  buildScaleChartPrompt,
  resolveScaleChartSpec,
  SCALE_CHART_MODEL,
  SCALE_CHART_QUALITY,
  SCALE_CHART_TAKES,
  type ScaleChartSpec,
} from '@/lib/studio/scale-chart'
import {
  buildCharacterLockPrompt,
  CHARACTER_LOCK_MODEL,
  CHARACTER_LOCK_QUALITY,
  CHARACTER_LOCK_SIZE,
  CHARACTER_LOCK_TAKES,
  isCharacterLockAnswered,
  resolveCharacterLockSpec,
} from '@/lib/studio/character-lock'
import type { Edge } from '@xyflow/react'
import { newSubmitKey, postGenerationSubmit } from '@/lib/media/submit-generation'
import { isCharacterLockData, isScaleChartData } from './power-studio-catalog'
import { SCALE_CHART_PERSON_HANDLE, SCALE_CHART_PRODUCT_HANDLE } from './power-studio-scale-chart'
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
  /** Images per Run. A Scale chart or Character lock makes 2 takes; everything else makes 1. */
  count: number
  /** What a Scale chart drew, saved on the block for the video's reference line. */
  scaleChart?: ScaleChartSpec
}

export type ResolveImageRunError =
  | { code: 'not_image_gen' }
  | { code: 'no_model' }
  | { code: 'no_prompt' }
  | { code: 'blob_reference' }
  | { code: 'too_many_refs'; max: number }
  | { code: 'scale_chart_inputs' }
  | { code: 'scale_chart_size' }
  | { code: 'character_lock_unanswered' }
  | { code: 'character_lock_incomplete' }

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

/** The image block wired into one handle, if it has a picture. */
function imageSourceOnHandle(
  nodeId: string,
  nodes: PowerStudioImageNode[],
  edges: Edge[],
  handle: string,
): PowerStudioImageNode | null {
  for (const edge of edges) {
    if (edge.target !== nodeId || edge.targetHandle !== handle) continue
    const source = nodes.find(node => node.id === edge.source)
    if (!source || NODE_OUTPUT_KIND[source.data.kind as PowerNodeKind] !== 'image') continue
    if (source.data.previewUrl?.trim()) return source
  }
  return null
}

/** ENG-1191 — the Scale chart writes its own prompt from its settings and the wired product. */
function resolveScaleChartRun(
  node: PowerStudioImageNode,
  nodes: PowerStudioImageNode[],
  edges: Edge[],
): { ok: true; request: ResolvedImageRun } | { ok: false; error: ResolveImageRunError } {
  const person = imageSourceOnHandle(node.id, nodes, edges, SCALE_CHART_PERSON_HANDLE)
  const product = imageSourceOnHandle(node.id, nodes, edges, SCALE_CHART_PRODUCT_HANDLE)
  if (!person || !product) return { ok: false, error: { code: 'scale_chart_inputs' } }
  const refs = [person, product].map(source => source.data.previewUrl!.trim())
  if (refs.some(url => url.startsWith('blob:'))) return { ok: false, error: { code: 'blob_reference' } }
  const spec = resolveScaleChartSpec(node.data.options, product.data.options)
  const prompt = spec ? buildScaleChartPrompt(spec) : null
  if (!spec || !prompt) return { ok: false, error: { code: 'scale_chart_size' } }
  return {
    ok: true,
    request: {
      prompt,
      model: SCALE_CHART_MODEL,
      quality: SCALE_CHART_QUALITY,
      gpt_size: '1:1',
      size: '1:1',
      reference_image_urls: refs,
      count: SCALE_CHART_TAKES,
      scaleChart: spec,
    },
  }
}

/** ENG-1190 — the Character lock writes its own prompt from its answers. It takes no pictures in. */
function resolveCharacterLockRun(
  node: PowerStudioImageNode,
): { ok: true; request: ResolvedImageRun } | { ok: false; error: ResolveImageRunError } {
  // Never draw the default person for someone who has not answered a single question.
  if (!isCharacterLockAnswered(node.data.options)) return { ok: false, error: { code: 'character_lock_unanswered' } }
  const prompt = buildCharacterLockPrompt(resolveCharacterLockSpec(node.data.options))
  if (!prompt) return { ok: false, error: { code: 'character_lock_incomplete' } }
  return {
    ok: true,
    request: {
      prompt,
      model: CHARACTER_LOCK_MODEL,
      quality: CHARACTER_LOCK_QUALITY,
      gpt_size: CHARACTER_LOCK_SIZE,
      size: CHARACTER_LOCK_SIZE,
      reference_image_urls: [],
      count: CHARACTER_LOCK_TAKES,
    },
  }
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
  if (isScaleChartData(node.data)) return resolveScaleChartRun(node, nodes, edges)
  if (isCharacterLockData(node.data)) return resolveCharacterLockRun(node)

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
      count: 1,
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
    case 'scale_chart_inputs':
      return 'Wire a person into Person and a product photo into Product.'
    case 'scale_chart_size':
      return 'Add the product’s real size (height, width or depth in cm) in the inspector.'
    case 'character_lock_unanswered':
      return 'Answer the Character lock questions first.'
    case 'character_lock_incomplete':
      return 'Finish the Character lock questions: say what your character is.'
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
  | { ok: true; imageUrl: string; generationId: string; images: Array<{ url: string; generationId: string }> }
  | { ok: false; message: string; code?: 'insufficient_credits'; required?: number }

/**
 * POST /api/v1/ai-images for one Power Studio image cube. The route makes at most `maxBatchFor` images
 * per request (one for GPT) and quietly clamps a bigger count, so the 2 GPT takes of a Scale chart or
 * Character lock go out as 2 requests side by side. Each is charged and refunded on its own; the takes
 * that worked are kept.
 */
export async function runImageGeneration(
  request: ResolvedImageRun,
  fetchImpl: typeof fetch = fetch,
): Promise<RunImageGenerationResult> {
  const perRequest = Math.min(request.count, maxBatchFor(request.model))
  if (request.count <= perRequest) return postImageGeneration(request, fetchImpl)
  const results = await Promise.all(
    Array.from({ length: Math.ceil(request.count / perRequest) }, (_, i) =>
      postImageGeneration({ ...request, count: Math.min(perRequest, request.count - i * perRequest) }, fetchImpl),
    ),
  )
  const images = results.flatMap(result => (result.ok ? result.images : []))
  if (images.length) return { ok: true, imageUrl: images[0].url, generationId: images[0].generationId, images }
  return results.find(result => !result.ok && result.code === 'insufficient_credits') ?? results[0]
}

async function postImageGeneration(
  request: ResolvedImageRun,
  fetchImpl: typeof fetch,
): Promise<RunImageGenerationResult> {
  try {
    const res = await postGenerationSubmit('/api/v1/ai-images', {
      prompt: request.prompt,
      model: request.model,
      quality: request.quality,
      gpt_size: request.gpt_size,
      size: request.size,
      count: request.count,
      watermark: false,
      client_source: 'power-studio',
      reference_image_urls: request.reference_image_urls.length
        ? request.reference_image_urls
        : undefined,
    }, newSubmitKey(), { fetchImpl })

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
    // Failed images in a batch are refunded by the route; keep the ones that worked.
    const images = (body.images ?? []).flatMap(image =>
      image.status === 'completed' && image.image_url ? [{ url: image.image_url, generationId: image.id }] : [],
    )
    if (!images.length) {
      // A retried submit whose first try is still making the picture (ENG-1781): not a failure.
      if (first.status === 'processing') {
        return { ok: false, message: 'This image is still being made. It will appear in your library.' }
      }
      return { ok: false, message: first.error_message || 'Image generation failed' }
    }

    return { ok: true, imageUrl: images[0].url, generationId: images[0].generationId, images }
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
