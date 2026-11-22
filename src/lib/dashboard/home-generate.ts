import { AUDIO_SCENE_MAX_PROMPT_CHARS } from '@/lib/ai/audio-scene-model'
import type { AutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import { MAX_PROMPT_LENGTH } from '@/lib/ai/ai-image-models'
import { AI_VIDEO_MODELS, getDefaultOptions, type ModelId } from '@/lib/ai/ai-video-models'
import { newSubmitKey, postGenerationSubmit } from '@/lib/media/submit-generation'

export const HOME_LIBRARY_HREF = '/dashboard/library'
export const HOME_VIDEO_MODEL = 'seedance-2-5' as const
export const HOME_VOICE_DURATION_SECONDS = 15
export const HOME_VOICE_OUTPUT_CONFIG = {
  speechRate: 0,
  loudness: 0,
  pitch: 0,
  format: 'mp3' as const,
  sampleRate: 44_100 as const,
}

export type HomeGenerateMode = 'image' | 'video' | 'voice'

export interface HomeGenerateSuccess {
  mode: HomeGenerateMode
  prompt: string
  id: string
  libraryHref: typeof HOME_LIBRARY_HREF
  studioHref: string
  studioLabel: string
}

export class HomeGenerateError extends Error {
  /** 'usage': refused because the week's usage ran out, so Home can offer the plans. */
  readonly code?: 'usage'
  constructor(message: string, code?: 'usage') {
    super(message)
    this.name = 'HomeGenerateError'
    this.code = code
  }
}

/** ENG-2249: the plain words for a 402, instead of the API's raw "Insufficient credits". */
export const HOME_OUT_OF_USAGE = "This needs more usage than you have left this week."

async function refusal(response: Response, fallback: string): Promise<HomeGenerateError> {
  if (response.status === 402) return new HomeGenerateError(HOME_OUT_OF_USAGE, 'usage')
  return new HomeGenerateError(await readError(response, fallback))
}

/** The video Home makes: a free user's fitting clip (ENG-2249), otherwise the default model. */
export interface HomeVideoChoice {
  model: ModelId
  options: Record<string, unknown>
}

export function homeVideoChoice(free: { model: ModelId; options: Record<string, unknown> } | null): HomeVideoChoice {
  return free ?? { model: HOME_VIDEO_MODEL, options: getDefaultOptions(HOME_VIDEO_MODEL) }
}

function trimmedPrompt(value: string, max: number): string {
  const prompt = value.trim()
  if (!prompt) throw new HomeGenerateError('Write a short description first.')
  if (prompt.length > max) throw new HomeGenerateError(`Keep the description under ${max} characters.`)
  return prompt
}

async function readError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => null) as { error?: unknown } | null
  return typeof body?.error === 'string' && body.error.trim() ? body.error : fallback
}

export async function generateHomeImage(rawPrompt: string): Promise<HomeGenerateSuccess> {
  const prompt = trimmedPrompt(rawPrompt, MAX_PROMPT_LENGTH)
  const configure = await fetch('/api/v1/ai-images/configure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, referenceImages: [], imageCount: 1 }),
  })
  if (!configure.ok) throw new HomeGenerateError(await readError(configure, 'Could not configure this image.'))
  const configured = await configure.json().catch(() => null) as { plan?: AutoImagePlan } | null
  if (!configured?.plan) throw new HomeGenerateError('Could not configure this image.')

  const generate = await postGenerationSubmit('/api/v1/ai-images', {
    prompt,
    size: configured.plan.size,
    count: 1,
    watermark: false,
    model: configured.plan.model,
    quality: configured.plan.quality,
    gpt_size: configured.plan.aspectRatio,
    autoPlan: configured.plan,
  }, newSubmitKey())
  if (!generate.ok) throw await refusal(generate, 'Could not generate this image.')
  const generated = await generate.json().catch(() => null) as { images?: Array<{ id?: unknown }> } | null
  const id = generated?.images?.find(image => typeof image.id === 'string')?.id
  if (typeof id !== 'string') throw new HomeGenerateError('The image was accepted but no file id came back. Check Library.')
  return {
    mode: 'image',
    prompt,
    id,
    libraryHref: HOME_LIBRARY_HREF,
    studioHref: '/dashboard/ai-images',
    studioLabel: 'Open in Image',
  }
}

export async function generateHomeVideo(rawPrompt: string, choice: HomeVideoChoice = homeVideoChoice(null)): Promise<HomeGenerateSuccess> {
  const prompt = trimmedPrompt(rawPrompt, AI_VIDEO_MODELS[choice.model].maxPromptChars)
  const generate = await postGenerationSubmit('/api/v1/ai-videos', { prompt, model: choice.model, options: choice.options }, newSubmitKey())
  if (!generate.ok) throw await refusal(generate, 'Could not generate this video.')
  const generated = await generate.json().catch(() => null) as { ids?: unknown; id?: unknown } | null
  const id = Array.isArray(generated?.ids) && typeof generated.ids[0] === 'string'
    ? generated.ids[0]
    : typeof generated?.id === 'string' ? generated.id : null
  if (!id) throw new HomeGenerateError('The video was accepted but no file id came back. Check Library.')
  return {
    mode: 'video',
    prompt,
    id,
    libraryHref: HOME_LIBRARY_HREF,
    studioHref: '/dashboard/ai-videos',
    studioLabel: 'Open in Video',
  }
}

export async function generateHomeVoice(rawPrompt: string): Promise<HomeGenerateSuccess> {
  const prompt = trimmedPrompt(rawPrompt, AUDIO_SCENE_MAX_PROMPT_CHARS)
  const generate = await fetch('/api/audio-scenes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      generationId: crypto.randomUUID(),
      sourceMode: 'text',
      promptParts: [{ type: 'text', text: prompt }],
      references: [],
      imageAssetId: null,
      requestedDurationSeconds: HOME_VOICE_DURATION_SECONDS,
      config: HOME_VOICE_OUTPUT_CONFIG,
    }),
  })
  if (generate.status === 404) throw new HomeGenerateError('Seed Audio is not on for this environment.')
  if (!generate.ok) throw new HomeGenerateError(await readError(generate, 'Could not generate this audio.'))
  const generated = await generate.json().catch(() => null) as { generation?: { id?: unknown } } | null
  const id = generated?.generation && typeof generated.generation.id === 'string' ? generated.generation.id : null
  if (!id) throw new HomeGenerateError('The audio was accepted but no file id came back. Check Library.')
  return {
    mode: 'voice',
    prompt,
    id,
    libraryHref: HOME_LIBRARY_HREF,
    studioHref: '/dashboard/ai-audio?mode=sound-scene',
    studioLabel: 'Open in Audio',
  }
}

export function generateHomeMedia(mode: HomeGenerateMode, prompt: string, video?: HomeVideoChoice): Promise<HomeGenerateSuccess> {
  if (mode === 'image') return generateHomeImage(prompt)
  if (mode === 'video') return generateHomeVideo(prompt, video)
  return generateHomeVoice(prompt)
}
