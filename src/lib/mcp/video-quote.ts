import {
  AI_VIDEO_MODELS,
  getModelAudioDefault,
  getModelDurationBounds,
  getModelResolutionDefault,
  isHiddenVideoModel,
  resolveModelResolution,
  type ModelId,
} from '@/lib/ai/ai-video-models'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import { formatUsageDollars } from '@/lib/usage/prices'
import { MCP_VIDEO } from '@/lib/mcp/public-tools'
import {
  isMcpV1VideoModel,
  mcpVideoRatioDefault,
  validateReferenceRoles,
  type McpV1VideoModelId,
  type McpVideoStartInput,
} from '@/lib/mcp/video-catalog'

export type McpVideoQuote = {
  ok: true
  usageCents: number
  usageDollars: string
  historicalDefault: boolean
  body: Record<string, unknown>
}

export type McpVideoQuoteFailure = { ok: false; message: string }

function modelOrError(requested: string | undefined): McpV1VideoModelId | McpVideoQuoteFailure {
  const id = requested?.trim() || MCP_VIDEO.model
  if (!isMcpV1VideoModel(id) || isHiddenVideoModel(id)) {
    return { ok: false, message: 'That video model is not available. Call list_video_models.' }
  }
  return id
}

function referenceUrlsIn(options: Record<string, unknown>): string[] {
  const urls: string[] = []
  for (const key of ['firstFrameUrl', 'imgUrl', 'lastFrameUrl']) {
    if (typeof options[key] === 'string') urls.push(options[key])
  }
  if (Array.isArray(options.referenceImageUrls)) {
    urls.push(...options.referenceImageUrls.filter((url): url is string => typeof url === 'string'))
  }
  if (Array.isArray(options.references)) {
    for (const entry of options.references as unknown[]) {
      const url = entry && typeof entry === 'object' ? (entry as { url?: unknown }).url : undefined
      if (typeof url === 'string') urls.push(url)
    }
  }
  return urls
}

/**
 * Builds the same body `runPublisherVideoPost` will normalize again.
 * A prompt with no other fields stays on the historical Kling 3.0, 3s, 720p, 16:9, silent request.
 */
export function prepareMcpVideoQuote(
  input: McpVideoStartInput,
  referenceOptions: Record<string, unknown>,
): McpVideoQuote | McpVideoQuoteFailure {
  const model = modelOrError(input.model)
  if (typeof model !== 'string') return model
  const roleError = validateReferenceRoles(model, input.references ?? [])
  if (roleError) return { ok: false, message: roleError }

  const config = AI_VIDEO_MODELS[model]
  if (config.requiresImage === true && !(input.references ?? []).some((reference) => reference.role === 'first_frame')) {
    return { ok: false, message: `${config.label} animates a picture. Add one as first_frame, a photo, or referenceChoice.` }
  }
  const prompt = input.prompt.trim()
  if (prompt.length > config.maxPromptChars) {
    return { ok: false, message: `Prompt exceeds ${config.maxPromptChars} characters` }
  }
  const negative = input.negativePrompt?.trim()
  if (negative && negative.length > config.maxNegativePromptChars) {
    return { ok: false, message: `Negative prompt exceeds ${config.maxNegativePromptChars} characters` }
  }

  const bounds = getModelDurationBounds(model)
  const duration = input.duration ?? (model === MCP_VIDEO.model
    ? MCP_VIDEO.seconds
    : config.options.duration.default)
  if (!Number.isInteger(duration) || duration < bounds.min || duration > bounds.max) {
    return { ok: false, message: `Duration must be ${bounds.min} to ${bounds.max} seconds for this model.` }
  }

  const resolution = input.resolution === undefined
    ? (model === MCP_VIDEO.model ? MCP_VIDEO.resolution : getModelResolutionDefault(model as ModelId))
    : resolveModelResolution(model as ModelId, input.resolution)
  if (!resolution) return { ok: false, message: 'That resolution is not available for this model.' }

  // ENG-2453: a model with no shape option (Wan 3.0 I2V, HappyHorse 1.1 I2V) takes its first
  // frame's shape, so no ratio is sent and an asked one is not checked against an empty list.
  const ratioDefault = mcpVideoRatioDefault(model)
  const ratio = ratioDefault === undefined ? undefined : input.ratio ?? ratioDefault
  const ratios = (config.options as { ratio?: { choices?: readonly string[] } }).ratio?.choices ?? []
  if (ratio !== undefined && !ratios.includes(ratio)) {
    return { ok: false, message: 'That shape is not available for this model.' }
  }

  const audioDefault = getModelAudioDefault(model as ModelId)
  if (input.generateAudio !== undefined && audioDefault === undefined) {
    return { ok: false, message: 'This model always includes audio.' }
  }
  const generateAudio = input.generateAudio ?? (model === MCP_VIDEO.model ? MCP_VIDEO.generateAudio : (audioDefault ?? true))

  const options: Record<string, unknown> = {
    duration,
    resolution,
    ...(ratio !== undefined ? { ratio } : {}),
    quantity: 1,
    ...(audioDefault !== undefined ? { generateAudio } : {}),
    ...referenceOptions,
  }
  const normalized = normalizeVideoSubmission({
    prompt,
    ...(negative ? { negativePrompt: negative } : {}),
    model,
    options,
  }, { pricingMode: 'manual' })
  if (!normalized.ok) return { ok: false, message: normalized.message }
  // ENG-1490: a reference the model's branch does not read is refused here, before the charge,
  // never accepted, billed and silently left out of the job.
  const used = new Set(normalized.value.referencedUploads.map((upload) => upload.url))
  if (referenceUrlsIn(referenceOptions).some((url) => !used.has(url))) {
    return { ok: false, message: `${config.label} cannot use that reference, so nothing was started.` }
  }

  const historicalDefault = model === MCP_VIDEO.model
    && duration === MCP_VIDEO.seconds
    && resolution === MCP_VIDEO.resolution
    && ratio === '16:9'
    && generateAudio === false
    && !negative
    && (input.references?.length ?? 0) === 0

  const body: Record<string, unknown> = {
    prompt,
    model,
    ...(negative ? { negativePrompt: negative } : {}),
    options,
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  }
  return {
    ok: true,
    usageCents: normalized.value.totalCost,
    usageDollars: formatUsageDollars(normalized.value.totalCost),
    historicalDefault,
    body,
  }
}

export function freshQuoteText(quote: { usageCents: number; usageDollars: string }): string {
  return `This would use ${quote.usageDollars}. Say yes to start it. confirmedUsageCents: ${quote.usageCents}.`
}

export function estimateQuoteText(quote: { usageCents: number; usageDollars: string }): string {
  return `This would use ${quote.usageDollars}. confirmedUsageCents: ${quote.usageCents}.`
}
