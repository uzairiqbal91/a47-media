import { AI_VIDEO_MODELS, isSeedance2, type ModelId } from '@/lib/ai/ai-video-models'
import type { AutoVideoInputs, AutoVideoPlan, AutoVideoReferenceUse } from '@/lib/ai/ai-video-auto-contracts'
import type { SubmitFormData } from './AiVideoStudio'

type ModelOption = {
  choices?: readonly string[]
  min?: number
  max?: number
  default: unknown
}

function acceptedOptionValue(model: ModelId, key: string, value: unknown): boolean {
  const options = AI_VIDEO_MODELS[model].options as Record<string, ModelOption>
  const option = options[key]
  if (!option) return false
  if (option.choices) return typeof value === 'string' && option.choices.includes(value)
  if (typeof value === 'number') return value >= (option.min ?? -Infinity) && value <= (option.max ?? Infinity)
  return typeof value === typeof option.default
}

/**
 * Recreates the manual form state represented by a configured Auto recommendation. The plan's
 * reference assignments are the authority for where each already-uploaded file belongs, so the
 * user can adjust the form without uploading it again or changing its meaning.
 */
export function manualVideoPrefillFromAutoPlan(plan: AutoVideoPlan, inputs: AutoVideoInputs): SubmitFormData {
  const model = plan.model as ModelId
  const config = AI_VIDEO_MODELS[model]
  const options: Record<string, unknown> = { quantity: 1 }
  const settings = plan.settings

  if (typeof settings.duration === 'number' && acceptedOptionValue(model, 'duration', settings.duration)) options.duration = settings.duration
  if (acceptedOptionValue(model, 'ratio', settings.ratio)) options.ratio = settings.ratio
  if (acceptedOptionValue(model, 'resolution', settings.resolution)) options.resolution = settings.resolution
  if ((settings.audio === 'generated' || settings.audio === 'off') && acceptedOptionValue(model, 'generateAudio', true)) {
    options.generateAudio = settings.audio === 'generated'
  }

  const assignments = [...plan.referenceUses].sort((left, right) => left.referenceIndex - right.referenceIndex)
  const refsFor = (use: AutoVideoReferenceUse) => assignments.flatMap(({ referenceIndex, use: assignedUse }) => (
    assignedUse === use && inputs.references[referenceIndex] ? [inputs.references[referenceIndex]] : []
  ))

  if (isSeedance2(model)) {
    options.references = assignments.flatMap(({ referenceIndex, use }) => {
      const reference = inputs.references[referenceIndex]
      if (!reference) return []
      return [{
        type: reference.type,
        url: reference.url,
        role: use === 'reference_video' ? 'reference_video' : use === 'audio_reference' ? 'reference_audio' : 'reference_image',
        ...(reference.durationSec === undefined ? {} : { durationSec: reference.durationSec }),
      }]
    })
  } else if (config.provider === 'dashscope') {
    const source = refsFor('source_image')[0]
    if (config.requiresImage && source) options.imgUrl = source.url
    if (config.requiresReferences) {
      options.media = assignments.flatMap(({ referenceIndex }) => {
        const reference = inputs.references[referenceIndex]
        return reference?.type === 'image' ? [{ type: 'image', url: reference.url, name: `reference-${referenceIndex + 1}.jpg` }] : []
      })
    }
    const track = refsFor('audio_track')[0]
    if (track) options.audioUrl = track.url
  } else if (config.provider === 'google') {
    const editVideo = refsFor('edit_video')[0]
    if (plan.operation === 'edit_video' && editVideo) options.editVideoUrl = editVideo.url
    else options.referenceUrls = assignments.flatMap(({ referenceIndex }) => inputs.references[referenceIndex]?.url ?? [])
  } else if (config.provider === 'kling') {
    if (plan.operation === 'motion_transfer') {
      const appearance = refsFor('appearance_image')[0]
      const motion = refsFor('motion_video')[0]
      if (appearance) options.motionImageUrl = appearance.url
      if (motion) options.motionVideoUrl = motion.url
      // The manual form highlights Follow video when this is missing, then the server
      // used to reject the blank value. Video is the registry default (30s cap).
      options.characterOrientation = 'video'
    } else {
      options.referenceImageUrls = assignments.flatMap(({ referenceIndex }) => inputs.references[referenceIndex]?.url ?? [])
    }
  }

  return { prompt: inputs.prompt, model, options }
}
