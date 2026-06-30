import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'

// Model routing for story shots.
// - Auto: shots with reference assets → happyhorse-1.1-r2v (DashScope); shots
//   without → seedance-2-0 (BytePlus) I2V (keyframe as first_frame).
// - Override: the user can re-render a shot (or a whole batch) on a different
//   R2V model. All consume the keyframe + reference assets; the submit
//   layer dispatches by provider (DashScope buildWanInput reads options.media;
//   BytePlus submitSeedance2Job reads options.references).
// - happyhorse-1.0-r2v is kept in the union (no longer the default) so existing
//   story_shots rendered on 1.0 still resolve, label, and re-render.

export const STORY_RENDER_MODELS = ['happyhorse-1.1-r2v', 'happyhorse-1.0-r2v', 'wan2.7-r2v', 'seedance-2-0'] as const
export type StoryRenderModel = (typeof STORY_RENDER_MODELS)[number]
export const STORY_RENDER_MODEL_LABELS: Record<StoryRenderModel, string> = {
  'happyhorse-1.1-r2v': 'HappyHorse 1.1 R2V',
  'happyhorse-1.0-r2v': 'HappyHorse 1.0 R2V',
  'wan2.7-r2v': 'Wan 2.7 R2V',
  'seedance-2-0': 'Seedance 2.0 R2V',
}
export function isStoryRenderModel(v: unknown): v is StoryRenderModel {
  return typeof v === 'string' && (STORY_RENDER_MODELS as readonly string[]).includes(v)
}

// Which models can render a first+last-frame SEAM (continuous / match_cut chaining).
// Seedance uses first/last roles; Wan r2v maps to wan2.7-i2v with [first_frame,
// last_frame] media (see routeShot). HappyHorse CANNOT — DashScope i2v media is
// first_frame-only — so a HappyHorse-rendered seam silently drops the chain.
// Used by Step 6 to warn before a declared seam renders as a hard cut.
export function isSeamCapableModel(model: StoryRenderModel): boolean {
  return model === 'seedance-2-0' || model === 'wan2.7-r2v'
}
// The seam-capable models, for "switch to …" suggestions.
export const SEAM_CAPABLE_MODEL_LABELS = ['Seedance 2.0 R2V', 'Wan 2.7 R2V'] as const

// Official / best-available prompt guide per render model — surfaced as a help
// link next to the model selector so users can craft better motion prompts.
export const STORY_RENDER_MODEL_GUIDE_URLS: Record<StoryRenderModel, string> = {
  'seedance-2-0': 'https://docs.byteplus.com/en/docs/ModelArk/2222480',
  'wan2.7-r2v': 'https://www.alibabacloud.com/help/en/model-studio/text-to-video-prompt',
  'happyhorse-1.1-r2v': 'https://www.imagine.art/blogs/happy-horse-1-0-prompt-guide',
  'happyhorse-1.0-r2v': 'https://www.imagine.art/blogs/happy-horse-1-0-prompt-guide',
}

export interface ShotRouteInput {
  durationSec: number
  keyframeUrl: string // bridged ai_videos/{uid}/uploads/story/... URL
  referenceUrls: string[] // bridged, ordered by position
  // project-level "generate audio" choice. Maps to Seedance's `generate_audio`
  // flag; HappyHorse/Wan (DashScope) have no toggle (HappyHorse is natively
  // audio), so this is a no-op there. Defaults on.
  generateAudio?: boolean
  // continuous-seam pin: the next shot's opening keyframe. When set, render in
  // first+last frame mode (Seedance) so this shot ENDS on it → seamless handoff.
  // (DashScope first+last is Phase 2; ignored there for now.)
  lastFrameUrl?: string
  // project orientation; applied to the provider ratio. Defaults 9:16.
  aspectRatio?: string
  // face-block routing (auto only): a PHOTOREAL (cinematic/legacy) shot WITH a
  // character → HappyHorse (Seedance blocks real faces); else → Seedance.
  hasCharacterReference?: boolean
  visualStyle?: string | null
}

// Moderation/copyright rejection detection. Both providers screen the prompt
// text pre-generation and reject recognizable IP: BytePlus/Seedance returns
// "...output video may be related to copyright restrictions"; DashScope maps
// IPInfringementSuspect to a "copyrighted characters or brands" message and
// DataInspectionFailed to a moderation message. Used to surface a copyright-
// specific error + the "Refine prompt & retry" affordance.
export function isCopyrightError(message: string | null | undefined): boolean {
  if (!message) return false
  const m = message.toLowerCase()
  return (
    m.includes('copyright') ||
    m.includes('copyrighted characters') ||
    m.includes('intellectual property') ||
    m.includes('ip infringement') ||
    m.includes('infringement')
  )
}

// Seedance's photoreal real-person-face block (the reason HappyHorse exists as a
// fallback). Auto-routing avoids it predictively (Layer 1), but a face can slip into
// a Seedance shot the heuristic missed — detect it so the UI can offer a one-click
// re-render on HappyHorse (which doesn't moderate faces). Patterns mirror the
// "Real faces not supported" category in video-error-categories.ts.
export function isFaceBlockError(message: string | null | undefined): boolean {
  if (!message) return false
  const m = message.toLowerCase()
  return (
    m.includes('sensitivecontent') ||
    m.includes('sensitive content') ||
    m.includes('privacyinformation') ||
    m.includes('real person face') ||
    m.includes('real human face') ||
    m.includes('real faces') ||
    m.includes('face detected')
  )
}

export interface ShotRoute {
  // the API model id sent to the provider + stored on the generation row. Usually
  // a StoryRenderModel, but a continuous Wan seam maps to 'wan2.7-i2v' (first+last).
  model: string
  provider: 'dashscope' | 'byteplus'
  creditCost: number
  options: Record<string, unknown>
}

/**
 * Default model when the user hasn't overridden. Seedance 2.0 is the PREFERRED engine
 * (seam-capable + strong); its one limitation is provider moderation of photoreal
 * real-person faces. So a PHOTOREAL (cinematic, or legacy null-style) shot that contains
 * a CHARACTER falls back to HappyHorse (face-safe — but can't chain seams). Everything
 * else — all non-photoreal styles, and all face-less shots — → Seedance, so seams chain.
 */
export function autoModel(opts: { hasCharacterReference: boolean; visualStyle: string | null }): StoryRenderModel {
  const photoreal = opts.visualStyle === 'cinematic' || opts.visualStyle == null
  return photoreal && opts.hasCharacterReference ? 'happyhorse-1.1-r2v' : 'seedance-2-0'
}

export function routeShot(input: ShotRouteInput, modelOverride?: StoryRenderModel | null): ShotRoute {
  const { durationSec, keyframeUrl, referenceUrls, generateAudio = true, lastFrameUrl, aspectRatio = '9:16' } = input
  // A continuous seam needs first+last frame, which only Seedance supports today
  // (Phase 1). When no explicit model is chosen, route the seam to Seedance so it
  // can chain; an explicit DashScope choice is honored but skips the pin (Phase 2).
  // Auto-route is face-aware (above). A seam (lastFrameUrl) doesn't force Seedance:
  // autoModel already prefers Seedance for everything EXCEPT photoreal-character shots,
  // which MUST stay on HappyHorse (face-safe) even though their seam then won't chain.
  const model = modelOverride ?? autoModel({
    hasCharacterReference: input.hasCharacterReference ?? referenceUrls.length > 0,
    visualStyle: input.visualStyle ?? null,
  })
  const refs = referenceUrls.slice(0, 4)

  if (model === 'seedance-2-0') {
    // Continuous seam → first+last frame (pin opening + boundary). Seedance 2.0's
    // content[] supports first_frame + last_frame + reference_image TOGETHER —
    // reference_image influences subject/MOTION without constraining the pinned
    // frames — so we KEEP the refs (the motion board especially, which guides
    // movement; char refs reinforce identity). Non-seam: R2V (reference_image)
    // when refs exist; else I2V (first_frame).
    const references = lastFrameUrl
      ? [
          { type: 'image', url: keyframeUrl, role: 'first_frame' },
          { type: 'image', url: lastFrameUrl, role: 'last_frame' },
          ...refs.map(url => ({ type: 'image', url, role: 'reference_image' })),
        ]
      : refs.length > 0
        ? [
            { type: 'image', url: keyframeUrl, role: 'reference_image' },
            ...refs.map(url => ({ type: 'image', url, role: 'reference_image' })),
          ]
        : [{ type: 'image', url: keyframeUrl, role: 'first_frame' }]
    return {
      model,
      provider: 'byteplus',
      creditCost: calculateVideoCreditCost('seedance-2-0', durationSec, '720p'),
      options: { ratio: aspectRatio, duration: durationSec, resolution: '720p', generate_audio: generateAudio, watermark: false, references },
    }
  }

  // Wan continuous seam → first+last frame. DashScope first+last is the I2V
  // model (`wan2.7-i2v`) with media [first_frame, last_frame] (verified) — NOT a
  // flf2v model and NOT reference_image (refs dropped; identity from the frames).
  // HappyHorse can't do first+last on DashScope, so a HappyHorse seam falls
  // through to normal R2V below (no chain).
  if (lastFrameUrl && model === 'wan2.7-r2v') {
    return {
      model: 'wan2.7-i2v',
      provider: 'dashscope',
      creditCost: calculateVideoCreditCost('wan2.7-i2v', durationSec, '720P'),
      options: {
        // ratio is REQUIRED on DashScope or it defaults to 16:9 landscape — every
        // other branch passes it; the seam branch was the one omission. (If first+
        // last frames end up driving orientation, this is harmless.)
        ratio: aspectRatio,
        duration: durationSec,
        resolution: '720P',
        media: [
          { type: 'first_frame', url: keyframeUrl, name: 'first.png' },
          { type: 'last_frame', url: lastFrameUrl, name: 'last.png' },
        ],
      },
    }
  }

  // DashScope r2v (happyhorse-1.1-r2v | happyhorse-1.0-r2v | wan2.7-r2v) — all consume options.media
  // via buildWanInput. The approved keyframe rides as the FIRST reference_image.
  // ratio '9:16' is REQUIRED: DashScope R2V defaults to 16:9 landscape without
  // it (the keyframe/refs don't drive orientation), which broke vertical output.
  const media = [
    { type: 'reference_image', url: keyframeUrl, name: 'keyframe.png' },
    ...refs.map((url, i) => ({ type: 'reference_image', url, name: `ref${i + 1}.png` })),
  ].slice(0, 5)
  return {
    model,
    provider: 'dashscope',
    creditCost: calculateVideoCreditCost(model, durationSec, '720P'),
    options: { ratio: aspectRatio, duration: durationSec, resolution: '720P', media },
  }
}
