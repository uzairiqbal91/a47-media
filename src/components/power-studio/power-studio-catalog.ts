/**
 * Single add catalog for Power Studio sidebar + right-click.
 * Image/video tiles come from the same registries AI Images / AI Videos use.
 */

import { AI_IMAGE_MODELS, VALID_MODELS } from '@/lib/ai/ai-image-models'
import {
  AI_VIDEO_MODELS,
  getVisibleProviderGroups,
  type ModelId,
  type VideoGenerationMode,
} from '@/lib/ai/ai-video-models'
import { GENJUTSU_RESTYLE_STYLES } from '@/lib/ai/genjutsu-restyle-styles'
import { CHARACTER_LOCK_MODEL } from '@/lib/studio/character-lock'
import { CHARACTER_LOCK_CATALOG_ID, SCALE_CHART_CATALOG_ID, SCALE_CHART_MODEL } from '@/lib/studio/scale-chart'
import {
  POWER_NODE_KIND_LABEL,
  NODE_INPUT_KINDS,
  NODE_OUTPUT_KIND,
  type PowerNodeData,
  type PowerNodeKind,
  type PowerNodeOptionValue,
  type PortKind,
} from './power-studio-graph'
import { CATALOG_CARD_COPY, type CatalogCardCopy } from './power-studio-catalog-copy'

export type CatalogCategory = 'tools' | 'image' | 'video'

export type CatalogEntry = {
  id: string
  category: CatalogCategory
  boxKind: PowerNodeKind
  title: string
  subtitle?: string
  provider?: string
  modelId?: string
  videoProductKey?: string
  videoModes?: { mode: VideoGenerationMode; modelId: ModelId; label: string }[]
  /** Image tab section. Blocks that keep people and products the same across a video. */
  group?: 'consistent'
  /** The hover card (ENG-1147), from `power-studio-catalog-copy.ts`. */
  card?: CatalogCardCopy
  /** Adds the `from` block with this prompt and these settings already set (Cyber casting, ENG-1166). */
  preset?: { from: string; text: string; options: Record<string, PowerNodeOptionValue> }
}

export const CATALOG_CATEGORY_LABEL: Record<CatalogCategory, string> = {
  tools: 'Tools',
  image: 'Image',
  video: 'Video',
}

export const CATALOG_CATEGORY_SUBTITLE: Record<CatalogCategory, string> = {
  tools: 'Inputs for the board',
  image: 'Generate from text',
  video: 'Generate from text or image',
}

/** Existing boards, UGC, Product Hero, and Extend stay on this id so they keep reference-to-video. */
export const SEEDANCE_25_REFERENCE_CATALOG_ID = 'video-seedance-2-5'
/** First frame, last frame, or prompt-only. A blank board starts here. */
export const SEEDANCE_25_FRAMES_CATALOG_ID = 'video-seedance-2-5-frames'
/** ENG-2134: Seedance 2.5 Flash, split the same way as 2.5. */
export const SEEDANCE_25_FLASH_REFERENCE_CATALOG_ID = 'video-seedance-2-5-flash'
export const SEEDANCE_25_FLASH_FRAMES_CATALOG_ID = 'video-seedance-2-5-flash-frames'

/** Same split for MiniMax H3: one block for frames or prompt-only, one for reference media. */
export const MINIMAX_H3_REFERENCE_CATALOG_ID = 'video-minimax-h3-max-reference'
export const MINIMAX_H3_FRAMES_CATALOG_ID = 'video-minimax-h3-max'

export function seedanceCanvasPorts(
  catalogId: string | null | undefined,
): 'reference' | 'frames' | null {
  if (catalogId === SEEDANCE_25_REFERENCE_CATALOG_ID || catalogId === SEEDANCE_25_FLASH_REFERENCE_CATALOG_ID) return 'reference'
  if (catalogId === SEEDANCE_25_FRAMES_CATALOG_ID || catalogId === SEEDANCE_25_FLASH_FRAMES_CATALOG_ID) return 'frames'
  return null
}

/** Port layout for the blocks that are split in two: Seedance 2.5 and MiniMax H3. */
export function videoCanvasPorts(
  catalogId: string | null | undefined,
): 'reference' | 'frames' | null {
  if (catalogId === MINIMAX_H3_REFERENCE_CATALOG_ID) return 'reference'
  if (catalogId === MINIMAX_H3_FRAMES_CATALOG_ID) return 'frames'
  return seedanceCanvasPorts(catalogId)
}

/**
 * HappyHorse and Wan keep Reference as its own mode. Text and Image are one choice:
 * an empty picture port runs from the prompt, and a wired picture becomes the start frame.
 */
export function canvasVideoModeChoices(
  modes: { mode: VideoGenerationMode; modelId: string; label: string }[] | undefined,
  currentModelId: string | null | undefined,
): { mode: VideoGenerationMode; modelId: string; label: string }[] {
  if (!modes || modes.length === 0) return []
  const text = modes.find(mode => mode.mode === 't2v')
  const image = modes.find(mode => mode.mode === 'i2v')
  const reference = modes.find(mode => mode.mode === 'r2v')
  if (!text || !image) return modes
  const textChoice = currentModelId === image.modelId ? image : text
  return [
    { ...textChoice, label: 'Text / Image' },
    ...(reference ? [{ ...reference, label: 'Reference' }] : []),
  ]
}

/**
 * ENG-1166: a fixed casting script, so every casting clip shows the same turns on the same plain set.
 * Says "character", not "person", so it reads right for the animals and creatures Character lock makes (ENG-1190).
 */
export const CYBER_CASTING_PROMPT =
  'Casting tape of the character in @Image 1. Plain light grey studio background, steady camera at chest height, soft even light. ' +
  'The character faces the camera, turns slightly to their left, back to the camera, slightly to their right, then faces the camera again. ' +
  'Calm, natural movement. Same face, body, colours and clothes throughout. No other characters, no text, no music.'

const TOOL_ENTRIES: CatalogEntry[] = [
  {
    id: 'tool-prompt',
    category: 'tools',
    boxKind: 'prompt',
    title: POWER_NODE_KIND_LABEL.prompt,
    subtitle: 'Write words on the board',
  },
  {
    id: 'tool-upload-image',
    category: 'tools',
    boxKind: 'uploadImage',
    title: POWER_NODE_KIND_LABEL.uploadImage,
    subtitle: 'Drop a picture into the graph',
  },
  {
    id: 'tool-upload-video',
    category: 'tools',
    boxKind: 'uploadVideo',
    title: POWER_NODE_KIND_LABEL.uploadVideo,
    subtitle: 'Drop a clip into the graph',
  },
]

/** ENG-1250 — Topaz upscale. Wire a video in, pick a model and size in the Inspector; outputs the sharper copy. */
const UPSCALE_ENTRY: CatalogEntry = {
  id: 'tool-upscale',
  category: 'tools',
  boxKind: 'upscale',
  title: POWER_NODE_KIND_LABEL.upscale,
  subtitle: 'Upscale a video to 1080p or 4K',
  provider: 'Topaz',
}

/** ENG-1249 — Reframe: AI fill on Luma. Wire a video in, pick a shape; new picture fills the extra space. */
export const REFRAME_CATALOG_ID = 'tool-reframe'
const REFRAME_ENTRY: CatalogEntry = {
  id: REFRAME_CATALOG_ID,
  category: 'tools',
  boxKind: 'reframe',
  title: POWER_NODE_KIND_LABEL.reframe,
  subtitle: 'AI fill a video into a new shape',
  provider: 'Luma',
}

/** ENG-1249 — Smart crop: the same block in crop and follow mode. Free, our own crop, no Luma. */
export const SMART_CROP_CATALOG_ID = 'tool-smart-crop'

/** Smart crop stays hidden until its own switch is on (its ffmpeg load on Vercel is not sized yet). */
export function smartCropTileEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NEXT_PUBLIC_VIDEO_REFRAME_ENABLED === 'true' && env.NEXT_PUBLIC_VIDEO_SMART_CROP_ENABLED === 'true'
}
const SMART_CROP_ENTRY: CatalogEntry = {
  id: SMART_CROP_CATALOG_ID,
  category: 'tools',
  boxKind: 'reframe',
  title: 'Smart crop',
  subtitle: 'Free crop that follows the face',
}

/**
 * ENG-1495 — Remove background (fal BiRefNet). Starts as the photo kind; wiring a video in turns it
 * into the video kind (the canvas swaps it on connect).
 */
const REMOVE_BG_ENTRY: CatalogEntry = {
  id: 'tool-remove-background',
  category: 'tools',
  boxKind: 'removeBgImage',
  title: POWER_NODE_KIND_LABEL.removeBgImage,
  subtitle: 'Cut out a photo or video subject',
  provider: 'fal',
}

/** ENG-1191 — "Keep it consistent" blocks: image gen blocks that write their own prompt. */
const CONSISTENT_ENTRIES: CatalogEntry[] = [
  {
    id: SCALE_CHART_CATALOG_ID,
    category: 'image',
    boxKind: 'imageGen',
    title: 'Scale chart',
    subtitle: 'Person and product at their real sizes',
    provider: AI_IMAGE_MODELS[SCALE_CHART_MODEL].provider,
    modelId: SCALE_CHART_MODEL,
    group: 'consistent',
  },
  {
    id: CHARACTER_LOCK_CATALOG_ID,
    category: 'image',
    boxKind: 'imageGen',
    title: 'Character lock',
    subtitle: 'Make up a person, seen from every side',
    provider: AI_IMAGE_MODELS[CHARACTER_LOCK_MODEL].provider,
    modelId: CHARACTER_LOCK_MODEL,
    group: 'consistent',
  },
]

/** Catalog id of the Cyber casting preset (ENG-1166). Adding a Character lock adds one wired to it. */
export const CYBER_CASTING_CATALOG_ID = 'tool-cyber-casting'

export function isCharacterLockData(data: Pick<PowerNodeData, 'catalogId'> | null | undefined): boolean {
  return data?.catalogId === CHARACTER_LOCK_CATALOG_ID
}

export function isScaleChartData(data: Pick<PowerNodeData, 'catalogId'> | null | undefined): boolean {
  return data?.catalogId === SCALE_CHART_CATALOG_ID
}

/**
 * ENG-1166 — use when the same person appears in more than one shot or video. Adds a Seedance 2.5
 * Reference block with the casting script. Wire the character picture into it, approve the clip
 * it makes, then wire that clip into the final video's reference slot.
 */
function cyberCastingEntry(seedanceReference: CatalogEntry): CatalogEntry {
  return {
    ...seedanceReference,
    id: CYBER_CASTING_CATALOG_ID,
    category: 'tools',
    title: 'Cyber casting',
    subtitle: 'Casting clip of a repeat character',
    preset: {
      from: SEEDANCE_25_REFERENCE_CATALOG_ID,
      text: CYBER_CASTING_PROMPT,
      options: { duration: 6, generateAudio: false, resolution: '480p' },
    },
  }
}

function imageEntries(): CatalogEntry[] {
  return VALID_MODELS.map(id => ({
    id: `image-${id}`,
    category: 'image' as const,
    boxKind: 'imageGen' as const,
    title: AI_IMAGE_MODELS[id].label,
    subtitle: AI_IMAGE_MODELS[id].description,
    provider: AI_IMAGE_MODELS[id].provider,
    modelId: id,
  }))
}

function videoEntries(): CatalogEntry[] {
  return getVisibleProviderGroups().flatMap(group =>
    group.products.flatMap(product => {
      // Seedance 2.0 stays in the video registry for old clips. It leaves this add list only.
      if (product.defaultModelId === 'seedance-2-0') return []
      const key = `${product.family}:${product.version}:${product.defaultModelId}`
      const shared = {
        category: 'video' as const,
        boxKind: 'videoGen' as const,
        subtitle: product.description,
        provider: group.label,
        modelId: product.defaultModelId,
        videoProductKey: key,
        videoModes: product.modes.map(mode => ({
          mode: mode.mode,
          modelId: mode.modelId,
          label: mode.label,
        })),
      }
      if (product.defaultModelId === 'seedance-2-5') {
        return [
          {
            ...shared,
            id: SEEDANCE_25_REFERENCE_CATALOG_ID,
            title: 'Seedance 2.5 Reference',
          },
          {
            ...shared,
            id: SEEDANCE_25_FRAMES_CATALOG_ID,
            title: 'Seedance 2.5',
            videoProductKey: `${key}:frames`,
          },
        ]
      }
      if (product.defaultModelId === 'seedance-2-5-flash') {
        return [
          {
            ...shared,
            id: SEEDANCE_25_FLASH_REFERENCE_CATALOG_ID,
            title: 'Seedance 2.5 Flash Reference',
          },
          {
            ...shared,
            id: SEEDANCE_25_FLASH_FRAMES_CATALOG_ID,
            title: 'Seedance 2.5 Flash',
            videoProductKey: `${key}:frames`,
          },
        ]
      }
      return [
        {
          ...shared,
          id: `video-${product.defaultModelId}`,
          title: product.label,
        },
      ]
    }),
  )
}

let cachedCatalog: CatalogEntry[] | null = null

/** Full flat catalog (tools, then images, then videos). */
export function getPowerStudioCatalog(): CatalogEntry[] {
  if (!cachedCatalog) {
    const videos = videoEntries()
    const seedanceReference = videos.find(entry => entry.id === SEEDANCE_25_REFERENCE_CATALOG_ID)
    const tools = [
      ...TOOL_ENTRIES,
      ...(seedanceReference ? [cyberCastingEntry(seedanceReference)] : []),
      ...(process.env.NEXT_PUBLIC_VIDEO_UPSCALE_ENABLED === 'true' ? [UPSCALE_ENTRY] : []),
      ...(smartCropTileEnabled() ? [SMART_CROP_ENTRY] : []),
      ...(process.env.NEXT_PUBLIC_VIDEO_REFRAME_ENABLED === 'true' ? [REFRAME_ENTRY] : []),
      ...(process.env.NEXT_PUBLIC_BACKGROUND_REMOVAL_ENABLED === 'true' ? [REMOVE_BG_ENTRY] : []),
    ]
    cachedCatalog = [...tools, ...CONSISTENT_ENTRIES, ...imageEntries(), ...videos].map(entry => ({
      ...entry,
      card: CATALOG_CARD_COPY[entry.id],
    }))
  }
  return cachedCatalog
}

export function catalogByCategory(category: CatalogCategory): CatalogEntry[] {
  return getPowerStudioCatalog().filter(entry => entry.category === category)
}

export function findCatalogEntry(id: string): CatalogEntry | undefined {
  return getPowerStudioCatalog().find(entry => entry.id === id)
}

/**
 * Sidebar/catalog entries whose output can legally wire into this input port.
 * Text ← Prompt; Image ← Upload image / Image gen; Video ← Upload video / Video gen.
 */
export function catalogEntriesForInputPort(port: PortKind): CatalogEntry[] {
  return getPowerStudioCatalog().filter(entry => NODE_OUTPUT_KIND[entry.boxKind] === port)
}

/** Entries whose output matches any of the accepted kinds (Reference slots). */
export function catalogEntriesForAcceptedPorts(accept: PortKind[]): CatalogEntry[] {
  const allowed = new Set(accept)
  return getPowerStudioCatalog().filter(entry => allowed.has(NODE_OUTPUT_KIND[entry.boxKind]))
}

/**
 * Catalog entries that accept this port as an input (drop targets when dragging from a source).
 * Text → Image gen / Video gen; Image → Image gen / Video gen; Video → Video gen.
 */
export function catalogEntriesThatAcceptPort(port: PortKind): CatalogEntry[] {
  return getPowerStudioCatalog().filter(entry => NODE_INPUT_KINDS[entry.boxKind].includes(port))
}

export function defaultOptionsForModel(modelId: string | null | undefined): Record<string, PowerNodeOptionValue> {
  if (!modelId || !(modelId in AI_VIDEO_MODELS)) return {}
  const options = AI_VIDEO_MODELS[modelId as ModelId].options as Record<
    string,
    { default?: PowerNodeOptionValue }
  >
  const out: Record<string, PowerNodeOptionValue> = {}
  for (const [key, spec] of Object.entries(options)) {
    if (spec.default !== undefined) out[key] = spec.default
  }
  // Power Studio: Seedance 2.5 defaults to 480p draft (AI Videos keeps Preview as a separate CTA).
  if (modelId === 'seedance-2-5') out.resolution = '480p'
  if (modelId === 'genjutsu-restyle') out.presetId = GENJUTSU_RESTYLE_STYLES[0].id
  return out
}

export function createDataFromCatalogEntry(entry: CatalogEntry): PowerNodeData {
  // A preset becomes an ordinary `from` block, so it runs, prices and reopens like one.
  const from = entry.preset ? findCatalogEntry(entry.preset.from) : undefined
  if (entry.preset && from) {
    const data = createDataFromCatalogEntry(from)
    return { ...data, label: entry.title, text: entry.preset.text, options: { ...data.options, ...entry.preset.options } }
  }
  const modelId = entry.modelId ?? null
  const mode = entry.videoModes?.find(item => item.modelId === modelId)?.mode ?? null
  return {
    kind: entry.boxKind,
    label: entry.title,
    text: '',
    status: 'idle',
    previewUrl: null,
    generationId: null,
    modelId,
    outputVersions: [],
    outputLayout: 'row',
    outputRuns: [],
    activeOutputRunId: null,
    pendingGenerationIds: [],
    runStartedAt: null,
    runProblem: null,
    uploadError: null,
    options:
      entry.boxKind === 'videoGen'
        ? defaultOptionsForModel(modelId)
        : entry.boxKind === 'reframe'
          ? { reframeMode: entry.id === SMART_CROP_CATALOG_ID ? 'crop_follow' : 'ai_fill' }
          : {},
    mode,
    catalogId: entry.id,
    referenceSlotCount:
      videoCanvasPorts(entry.id) === 'frames'
        ? 0
        : entry.id === SCALE_CHART_CATALOG_ID
          ? 2
          : entry.id === CHARACTER_LOCK_CATALOG_ID
            ? 0
            : entry.boxKind === 'imageGen' || entry.boxKind === 'videoGen'
              ? 1
              : 0,
    durationSec: null,
  }
}
