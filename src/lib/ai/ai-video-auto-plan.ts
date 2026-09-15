import 'server-only'

import { createHash } from 'node:crypto'
import {
  AI_VIDEO_MODELS, getDefaultOptions, getModelAudioDefault, getVisibleModelGroups,
  isModelReadyForSubmission, isSeedance2, SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS,
  type ModelId, type Provider,
} from '@/lib/ai/ai-video-models'
import { getAccountCount } from '@/lib/ai/byteplus-accounts'
import { normalizeVideoSubmission, type VideoSubmissionDraft } from '@/lib/ai/normalize-video-submission'
import {
  AUTO_VIDEO_POLICY_VERSION, autoVideoInputsSchema, autoVideoPlanSchema, autoVideoRouterCandidateSchema,
  type AutoVideoInputs, type AutoVideoOperation, type AutoVideoPlan,
  type AutoVideoReferenceUse, type AutoVideoRouterCandidate,
} from '@/lib/ai/ai-video-auto-contracts'

export type AutoVideoModelAvailability = Record<Provider, boolean>
type OperationUses = Partial<Record<AutoVideoOperation, readonly AutoVideoReferenceUse[]>>
export type AutoVideoCandidateFailureReason = 'reference_assignment' | 'normalization_failure'

class AutoVideoCandidateError extends Error {
  constructor(readonly reason: AutoVideoCandidateFailureReason, message: string) {
    super(message)
    this.name = 'AutoVideoCandidateError'
  }
}

export function autoVideoCandidateFailureReason(error: unknown): AutoVideoCandidateFailureReason {
  return error instanceof AutoVideoCandidateError ? error.reason : 'normalization_failure'
}

interface AutoVideoCapabilityPolicy {
  operations: OperationUses
  creativePriority: number
}

const multimodal: OperationUses = {
  // Storage verifies video signatures, not the dimensions Seedance requires. Client
  // dimensions cannot make a video eligible; keep video references out of Auto for now.
  create: [], reference_guided: ['visual_reference', 'character_reference', 'audio_reference'],
}
const imageReferences: OperationUses = { reference_guided: ['visual_reference', 'character_reference'] }

// Only Auto semantics live here. Hidden entries have no policy; a visible-model test requires
// an explicit decision for new entries. Priorities express creative preference, never prices.
export const AUTO_VIDEO_CAPABILITIES = {
  'seedance-2-0': { operations: multimodal, creativePriority: 20 },
  'seedance-2-0-fast': { operations: multimodal, creativePriority: 30 },
  'seedance-2-0-mini': { operations: multimodal, creativePriority: 40 },
  'seedance-2-5': { operations: multimodal, creativePriority: 10 },
  'gemini-omni-flash': { operations: { create: [], ...imageReferences, edit_video: ['edit_video'] }, creativePriority: 50 },
  'happyhorse-1.1-t2v': { operations: { create: [] }, creativePriority: 60 },
  'happyhorse-1.1-i2v': { operations: { animate_image: ['source_image'] }, creativePriority: 70 },
  // R2V stays image-only: the existing raw video and reference_video conversions disagree
  // between upload enumeration and provider materialization. Auto must never retype an input.
  'happyhorse-1.1-r2v': { operations: imageReferences, creativePriority: 80 },
  'wan2.7-t2v': { operations: { create: [], attach_audio: ['audio_track'] }, creativePriority: 90 },
  'wan2.7-i2v': { operations: { animate_image: ['source_image'], attach_audio: ['source_image', 'audio_track'] }, creativePriority: 100 },
  'wan2.7-r2v': { operations: imageReferences, creativePriority: 110 },
  // Mirror Wan 2.7 operations. Priorities stay after 2.7 so Auto does not reroute existing jobs.
  'wan3.0-t2v': { operations: { create: [], attach_audio: ['audio_track'] }, creativePriority: 115 },
  'wan3.0-i2v': { operations: { animate_image: ['source_image'], attach_audio: ['source_image', 'audio_track'] }, creativePriority: 116 },
  'wan3.0-r2v': { operations: imageReferences, creativePriority: 117 },
  'kling-3-0': { operations: { create: [] }, creativePriority: 120 },
  'kling-3-0-turbo': { operations: { create: [] }, creativePriority: 130 },
  'kling-3-0-omni': { operations: { create: [], ...imageReferences }, creativePriority: 140 },
  'kling-3-0-motion': { operations: { motion_transfer: ['appearance_image', 'motion_video'] }, creativePriority: 150 },
} satisfies Partial<Record<ModelId, AutoVideoCapabilityPolicy>>

export function getAutoVideoModelAvailability(): AutoVideoModelAvailability {
  return {
    byteplus: getAccountCount() > 0,
    dashscope: Boolean(process.env.DASHSCOPE_API_KEY?.trim()),
    google: Boolean(process.env.GEMINI_API_KEY?.trim()),
    kling: Boolean(process.env.KLING_API_KEY?.trim()),
  }
}

const useTypes: Record<AutoVideoReferenceUse, 'image' | 'video' | 'audio'> = {
  source_image: 'image', visual_reference: 'image', character_reference: 'image',
  reference_video: 'video', audio_reference: 'audio', audio_track: 'audio',
  edit_video: 'video', appearance_image: 'image', motion_video: 'video',
}

function policyFor(model: string, availability: AutoVideoModelAvailability): { model: ModelId; policy: AutoVideoCapabilityPolicy } {
  if (!Object.hasOwn(AUTO_VIDEO_CAPABILITIES, model) || !Object.hasOwn(AI_VIDEO_MODELS, model)) {
    throw new Error('This model is not supported by Auto')
  }
  const modelId = model as keyof typeof AUTO_VIDEO_CAPABILITIES
  const config = AI_VIDEO_MODELS[modelId]
  if (('hidden' in config && config.hidden) || !isModelReadyForSubmission(modelId) || availability[config.provider] !== true) {
    throw new Error('This model is not available for Auto')
  }
  return { model: modelId, policy: AUTO_VIDEO_CAPABILITIES[modelId] }
}

function materializeCandidate(rawCandidate: unknown, inputs: AutoVideoInputs, availability: AutoVideoModelAvailability) {
  const candidate = autoVideoRouterCandidateSchema.parse(rawCandidate)
  const { model, policy } = policyFor(candidate.model, availability)
  const config = AI_VIDEO_MODELS[model]
  const allowed = policy.operations[candidate.operation]
  if (!allowed) throw new Error('This operation is not supported by the model')
  const assignments = [...candidate.referenceUses].sort((a, b) => a.referenceIndex - b.referenceIndex)
  if (assignments.length !== inputs.references.length || assignments.some((assignment, index) => (
    assignment.referenceIndex !== index || !allowed.includes(assignment.use) || useTypes[assignment.use] !== inputs.references[index].type
  ))) throw new AutoVideoCandidateError('reference_assignment', 'Every reference must have exactly one supported use matching its media type')

  const count = (use: AutoVideoReferenceUse) => assignments.filter(ref => ref.use === use).length
  const operationValid = {
    create: assignments.length === 0,
    animate_image: assignments.length === 1 && count('source_image') === 1,
    reference_guided: assignments.length > 0,
    attach_audio: count('audio_track') === 1 && count('source_image') === (config.requiresImage ? 1 : 0),
    edit_video: assignments.length === 1 && count('edit_video') === 1,
    motion_transfer: assignments.length === 2 && count('appearance_image') === 1 && count('motion_video') === 1,
  }[candidate.operation]
  if (!operationValid) throw new AutoVideoCandidateError('reference_assignment', 'The references do not match the selected operation')

  const options: Record<string, unknown> = { ...getDefaultOptions(model), quantity: 1 }
  const refsFor = (use: AutoVideoReferenceUse) => assignments.filter(ref => ref.use === use).map(ref => inputs.references[ref.referenceIndex])
  if (isSeedance2(model)) {
    options.references = assignments.map(({ referenceIndex, use }) => {
      const ref = inputs.references[referenceIndex]
      return {
        type: ref.type, url: ref.url,
        role: use === 'reference_video' ? 'reference_video' : use === 'audio_reference' ? 'reference_audio' : 'reference_image',
        ...(ref.type === 'video' ? { durationSec: ref.durationSec ?? SEEDANCE_REFERENCE_VIDEO_HOLD_SECONDS }
          : ref.durationSec !== undefined ? { durationSec: ref.durationSec } : {}),
      }
    })
  } else if (config.provider === 'dashscope') {
    const track = refsFor('audio_track')[0]
    const isWan27InputContract = 'wan27InputContract' in config && config.wan27InputContract === true
    if (isWan27InputContract && config.requiresImage) {
      options.media = [{ type: 'first_frame', url: refsFor('source_image')[0].url, name: 'input.jpg' }]
      if (track) options.media.push({ type: 'driving_audio', url: track.url, name: 'driving-audio.wav' })
    } else if (isWan27InputContract && config.requiresReferences) {
      options.media = assignments.map(({ referenceIndex }) => ({
        type: 'reference_image', url: inputs.references[referenceIndex].url, name: `reference-${referenceIndex + 1}.jpg`,
      }))
    } else {
      if (config.requiresImage) options.imgUrl = refsFor('source_image')[0].url
      if (config.requiresReferences) options.media = assignments.map(({ referenceIndex }) => ({
        type: 'image', url: inputs.references[referenceIndex].url, name: `reference-${referenceIndex + 1}.jpg`,
      }))
    }
    if (track) {
      if (!('supportsAudio' in config) || !config.supportsAudio) throw new Error('This model does not support an audio track')
      if (track.durationSec !== undefined && (track.durationSec < config.audioMinDuration || track.durationSec > config.audioMaxDuration)) {
        throw new Error('Audio track duration is outside the model limits')
      }
      if (!isWan27InputContract || !config.requiresImage) options.audioUrl = track.url
    }
  } else if (config.provider === 'google') {
    if (candidate.operation === 'edit_video') options.editVideoUrl = refsFor('edit_video')[0].url
    else options.referenceUrls = assignments.map(ref => inputs.references[ref.referenceIndex].url)
  } else if (config.provider === 'kling') {
    if (candidate.operation === 'motion_transfer') {
      options.motionImageUrl = refsFor('appearance_image')[0].url
      options.motionVideoUrl = refsFor('motion_video')[0].url
      // Browser duration is not a billing authority; Motion Control reserves the default
      // orientation cap through the shared normalizer regardless of the claimed duration.
    } else options.referenceImageUrls = assignments.map(ref => inputs.references[ref.referenceIndex].url)
  }

  const draft: VideoSubmissionDraft = { prompt: inputs.prompt, model, options }
  const result = normalizeVideoSubmission(draft, { pricingMode: 'auto_conservative' })
  if (!result.ok) throw new Error(result.message)
  return { draft, normalized: result.value, candidate: { ...candidate, model, referenceUses: assignments } }
}

export interface AutoVideoCapabilityCard {
  model: ModelId
  label: string
  operations: AutoVideoOperation[]
  referenceUses: AutoVideoReferenceUse[]
  referenceUsesByOperation: OperationUses
}

export function eligibleAutoVideoCapabilities(
  rawInputs: unknown,
  availability: AutoVideoModelAvailability,
): AutoVideoCapabilityCard[] {
  const inputs = autoVideoInputsSchema.parse(rawInputs)
  const cards: AutoVideoCapabilityCard[] = []
  for (const model of getVisibleModelGroups().flatMap(group => group.models)) {
    let policy: AutoVideoCapabilityPolicy
    try { policy = policyFor(model, availability).policy } catch { continue }
    const referenceUsesByOperation: OperationUses = {}
    for (const [operation, allowed] of Object.entries(policy.operations) as Array<[AutoVideoOperation, readonly AutoVideoReferenceUse[]]>) {
      const referenceUses = inputs.references.map((ref, referenceIndex) => ({ referenceIndex, use: allowed.find(use => useTypes[use] === ref.type) }))
      try {
        materializeCandidate({ model, operation, referenceUses }, inputs, availability)
        referenceUsesByOperation[operation] = allowed
      } catch { /* Incompatible complete reference set: this operation is not offered. */ }
    }
    const operations = Object.keys(referenceUsesByOperation) as AutoVideoOperation[]
    if (operations.length) cards.push({
      model, label: AI_VIDEO_MODELS[model].label, operations,
      referenceUses: [...new Set(Object.values(referenceUsesByOperation).flat())], referenceUsesByOperation,
    })
  }
  return cards
}

export function autoVideoInputFingerprint(rawInputs: unknown): string {
  const inputs = autoVideoInputsSchema.parse(rawInputs)
  return createHash('sha256').update(JSON.stringify({
    policyVersion: AUTO_VIDEO_POLICY_VERSION,
    prompt: inputs.prompt,
    references: inputs.references.map(ref => [ref.url, ref.type, ref.durationSec ?? null, ref.width ?? null, ref.height ?? null]),
  })).digest('hex')
}

const operationReasons: Record<AutoVideoOperation, Pick<AutoVideoPlan, 'reasonCode' | 'reason'>> = {
  create: { reasonCode: 'text_generation', reason: 'Create a new video from your prompt using the model’s default settings.' },
  animate_image: { reasonCode: 'image_animation', reason: 'Animate the supplied image as the source scene.' },
  reference_guided: { reasonCode: 'reference_guidance', reason: 'Use every supplied reference to guide a new video.' },
  attach_audio: { reasonCode: 'audio_attachment', reason: 'Create visuals with the supplied audio track.' },
  edit_video: { reasonCode: 'video_edit', reason: 'Transform the supplied video according to your prompt.' },
  motion_transfer: { reasonCode: 'motion_transfer', reason: 'Apply movement from the video to the subject in the image.' },
}

export function normalizeAutoVideoCandidate(
  rawCandidate: unknown,
  rawInputs: unknown,
  availability: AutoVideoModelAvailability,
  source: AutoVideoPlan['source'] = 'ai',
): AutoVideoPlan {
  const inputs = autoVideoInputsSchema.parse(rawInputs)
  const { candidate, normalized } = materializeCandidate(rawCandidate, inputs, availability)
  const config = AI_VIDEO_MODELS[candidate.model]
  const motion = candidate.operation === 'motion_transfer'
  const uses = candidate.referenceUses.map(ref => ref.use)
  const providerDuration = config.provider === 'google' || motion || normalized.duration === -1
  const estimateKind = normalized.estimateKind === 'provider_reconciled' ? 'provider_reconciled'
    : providerDuration || uses.includes('reference_video') ? 'maximum_hold' : normalized.estimateKind
  const audioDefault = getModelAudioDefault(candidate.model)
  return autoVideoPlanSchema.parse({
    version: 1, policyVersion: AUTO_VIDEO_POLICY_VERSION, inputFingerprint: autoVideoInputFingerprint(inputs),
    ...candidate,
    settings: {
      duration: providerDuration ? 'provider_determined' : normalized.duration,
      ratio: config.requiresImage || candidate.operation === 'edit_video' || motion ? 'source_derived' : normalized.providerOptions.ratio,
      resolution: normalized.resolution,
      audio: uses.includes('audio_track') ? 'track' : uses.includes('audio_reference') ? 'reference'
        : audioDefault === undefined ? 'native' : !audioDefault ? 'off' : motion ? 'original' : 'generated',
    },
    quantity: 1, estimatedCredits: normalized.totalCost, estimateKind,
    ...operationReasons[candidate.operation],
    warnings: [
      ...(source === 'deterministic' ? ['Automatic selection was unavailable. This configuration uses a conservative reference mapping.'] : []),
      ...(estimateKind !== 'exact' ? ['Credits shown are the upfront hold. Final usage is reconciled through the existing billing process.'] : []),
    ],
    source,
  })
}

export function deterministicAutoVideoPlan(rawInputs: unknown, availability: AutoVideoModelAvailability): AutoVideoPlan {
  const inputs = autoVideoInputsSchema.parse(rawInputs)
  const cards = eligibleAutoVideoCapabilities(inputs, availability)
  cards.sort((a, b) => policyFor(a.model, availability).policy.creativePriority - policyFor(b.model, availability).policy.creativePriority)
  for (const card of cards) {
    const operation: AutoVideoOperation = inputs.references.length === 0 ? 'create'
      : inputs.references.every(ref => ref.type === 'audio') ? 'attach_audio' : 'reference_guided'
    const candidate: AutoVideoRouterCandidate = {
      model: card.model, operation,
      referenceUses: inputs.references.map((ref, referenceIndex) => ({
        referenceIndex, use: ref.type === 'image' ? 'visual_reference' : ref.type === 'video' ? 'reference_video'
          : operation === 'attach_audio' ? 'audio_track' : 'audio_reference',
      })),
    }
    try { return normalizeAutoVideoCandidate(candidate, inputs, availability, 'deterministic') } catch { /* Try the next complete generic mapping. */ }
  }
  throw new Error('No available model can safely use all references. Choose a model manually or change the references.')
}

/** Rebuild from current server policy; no settings or prices from the browser enter a draft. */
export function submissionDraftFromAutoPlan(
  rawPlan: unknown,
  rawInputs: unknown,
  availability: AutoVideoModelAvailability,
): VideoSubmissionDraft {
  const plan = autoVideoPlanSchema.parse(rawPlan)
  const inputs = autoVideoInputsSchema.parse(rawInputs)
  const candidate = { model: plan.model, operation: plan.operation, referenceUses: plan.referenceUses }
  const current = normalizeAutoVideoCandidate(candidate, inputs, availability, plan.source)
  // Configure can append analysis/fallback notices; display warnings do not authorize a draft.
  if (JSON.stringify({ ...plan, warnings: [] }) !== JSON.stringify({ ...current, warnings: [] })) {
    throw new Error('Video configuration changed. Configure it again.')
  }
  return materializeCandidate(candidate, inputs, availability).draft
}
