import { foldNegativeIntoPrompt } from '@/lib/ai/seedance-prompt-kit'
import {
  FalKlingApiError,
  submitFalQueueInput,
  type FalMinimaxEndpointId,
} from '@/lib/ai/fal-kling-video-provider'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

export type MinimaxH3ModelSlug = 'minimax-h3-max' | 'minimax-h3-max-reference'
export type MinimaxH3PromptExpansionMode = 'disabled' | 'balanced' | 'quality'

export interface MinimaxH3Reference {
  type: 'image' | 'video' | 'audio'
  url: string
  role: 'first_frame' | 'last_frame' | 'reference_image' | 'reference_video' | 'reference_audio'
}

export interface MinimaxH3SubmitOptions {
  duration: number
  resolution: string
  ratio: string
  promptExpansionMode: MinimaxH3PromptExpansionMode
  references: MinimaxH3Reference[]
}

const REFERENCE_ROLES = new Set<string>(['first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio'])
const EXPANSION_MODES = new Set<string>(['disabled', 'balanced', 'quality'])

/** fal's resolution enum is upper-case (`768P`); the registry and credit table use `768p`. */
export function minimaxH3FalResolution(resolution: string): '480P' | '768P' | '1080P' {
  const normalized = resolution.toUpperCase()
  if (normalized === '480P' || normalized === '768P' || normalized === '1080P') return normalized
  throw new FalKlingApiError(`MiniMax H3 does not support resolution ${resolution}`, 'config')
}

export function minimaxH3OptionsFromStored(stored: Record<string, unknown>): MinimaxH3SubmitOptions {
  const references = Array.isArray(stored.references)
    ? (stored.references as unknown[]).flatMap((entry): MinimaxH3Reference[] => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
        const ref = entry as Record<string, unknown>
        if (typeof ref.url !== 'string' || !ref.url) return []
        if (typeof ref.role !== 'string' || !REFERENCE_ROLES.has(ref.role)) return []
        if (ref.type !== 'image' && ref.type !== 'video' && ref.type !== 'audio') return []
        return [{ type: ref.type, url: ref.url, role: ref.role as MinimaxH3Reference['role'] }]
      })
    : []
  return {
    duration: Number(stored.duration ?? 5),
    resolution: typeof stored.resolution === 'string' ? stored.resolution : '768p',
    ratio: typeof stored.ratio === 'string' ? stored.ratio : '16:9',
    promptExpansionMode: typeof stored.promptExpansionMode === 'string' && EXPANSION_MODES.has(stored.promptExpansionMode)
      ? stored.promptExpansionMode as MinimaxH3PromptExpansionMode
      : 'disabled',
    references,
  }
}

function urlsForRole(references: MinimaxH3Reference[], role: MinimaxH3Reference['role']): string[] {
  return references.filter(reference => reference.role === role).map(reference => reference.url)
}

/**
 * The endpoint follows the block and what is attached: the Reference block is always
 * reference-to-video; the H3 Max block is image-to-video when a frame is attached and
 * text-to-video otherwise.
 */
export function resolveMinimaxH3Endpoint(
  modelSlug: string,
  references: MinimaxH3Reference[],
): FalMinimaxEndpointId {
  if (modelSlug === 'minimax-h3-max-reference') return 'minimax/h3-max/reference-to-video'
  if (modelSlug !== 'minimax-h3-max') throw new FalKlingApiError(`Unsupported MiniMax model slug: ${modelSlug}`, 'config')
  const first = urlsForRole(references, 'first_frame')[0]
  const last = urlsForRole(references, 'last_frame')[0]
  if (last && !first) throw new FalKlingApiError('MiniMax: last frame requires a first frame', 'config')
  return first ? 'minimax/h3-max/image-to-video' : 'minimax/h3-max/text-to-video'
}

export function buildMinimaxH3Input(
  endpointId: FalMinimaxEndpointId,
  prompt: string,
  options: MinimaxH3SubmitOptions,
  negativePrompt?: string | null,
): Record<string, unknown> {
  const { references } = options
  const first = urlsForRole(references, 'first_frame')[0]
  const last = urlsForRole(references, 'last_frame')[0]
  if (last && !first) throw new FalKlingApiError('MiniMax: last frame requires a first frame', 'config')

  // H3 has no negative-prompt field; fold it inline like the other prompt-only vendors.
  const input: Record<string, unknown> = {
    prompt: foldNegativeIntoPrompt(prompt.trim(), negativePrompt),
    duration: options.duration,
    resolution: minimaxH3FalResolution(options.resolution),
    enable_safety_checker: true,
    prompt_expansion_mode: options.promptExpansionMode,
  }

  if (endpointId === 'minimax/h3-max/image-to-video') {
    if (!first) throw new FalKlingApiError('Image-to-video requires a first frame', 'config')
    input.image_url = first
    if (last) input.end_image_url = last
    return input
  }

  input.aspect_ratio = options.ratio

  if (endpointId === 'minimax/h3-max/reference-to-video') {
    const images = urlsForRole(references, 'reference_image')
    const videos = urlsForRole(references, 'reference_video')
    const audios = urlsForRole(references, 'reference_audio')
    if (images.length + videos.length + audios.length === 0) {
      throw new FalKlingApiError('Reference-to-video requires at least one reference', 'config')
    }
    if (images.length) input.reference_image_urls = images
    if (videos.length) input.reference_video_urls = videos
    if (audios.length) input.reference_audio_urls = audios
    if (first) input.image_url = first
    if (last) input.end_image_url = last
  }

  return input
}

async function signReferences(references: MinimaxH3Reference[]): Promise<MinimaxH3Reference[]> {
  return Promise.all(references.map(async reference => ({ ...reference, url: await studioUrlForVendorFetch(reference.url) })))
}

export async function submitFalMinimaxH3Job(args: {
  endpointId: FalMinimaxEndpointId
  prompt: string
  options: MinimaxH3SubmitOptions
  negativePrompt?: string | null
  webhookUrl?: string
}): Promise<string> {
  const options = { ...args.options, references: await signReferences(args.options.references) }
  const input = buildMinimaxH3Input(args.endpointId, args.prompt, options, args.negativePrompt)
  return submitFalQueueInput(args.endpointId, input, args.webhookUrl)
}

/** Persist execution metadata on the row the drain, poll and webhook paths all read. */
export function attachMinimaxH3ExecutionMetadata(
  options: Record<string, unknown>,
  modelSlug: string,
): Record<string, unknown> {
  return {
    ...options,
    transport: 'fal' as const,
    falEndpointId: resolveMinimaxH3Endpoint(modelSlug, minimaxH3OptionsFromStored(options).references),
  }
}
