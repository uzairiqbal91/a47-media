/**
 * What each Power Studio cube needs wired (or typed) before Run can succeed.
 * Driven by the same registries AI Images / AI Videos use.
 */

import {
  isImageModelId,
  maxReferenceImagesFor,
  type ImageModelId,
  AI_IMAGE_MODELS,
} from '@/lib/ai/ai-image-models'
import {
  AI_VIDEO_MODELS,
  HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES,
  seedanceReferenceLimits,
  type ModelId,
} from '@/lib/ai/ai-video-models'
import { isCharacterLockData, isScaleChartData, videoCanvasPorts } from './power-studio-catalog'
import {
  DEFAULT_REFERENCE_SLOT_COUNT,
  FIRST_FRAME_HANDLE,
  LAST_FRAME_HANDLE,
  REMOVE_BG_MEDIA_HANDLE,
  type PowerNodeData,
  type PortKind,
  referenceHandleId,
} from './power-studio-graph'

export type PortNeed = 'required' | 'optional' | 'unused'

export type PortSpec = {
  /** React Flow handle id (`text`, `image`, `video`, or `ref-N`) */
  id: string
  /** Colour / legend key */
  kind: PortKind
  /** Source output kinds that may wire into this handle */
  accept: PortKind[]
  need: Exclude<PortNeed, 'unused'>
  /** Short label for the handle */
  label: string
}

export type RunRequirements = {
  /** Input ports to render on the cube */
  inputs: PortSpec[]
  /** Output port */
  output: PortKind
  /** Plain-English lines for the inspector */
  summary: string[]
  /** Whether the cube shows “+ Add another input” for more Reference slots */
  canAddReferenceSlot: boolean
}

const TEXT: PortSpec = { id: 'text', kind: 'text', accept: ['text'], need: 'required', label: 'Text' }
const TEXT_OPT: PortSpec = { id: 'text', kind: 'text', accept: ['text'], need: 'optional', label: 'Text' }
const IMAGE: PortSpec = { id: 'image', kind: 'image', accept: ['image'], need: 'required', label: 'Image' }
const VIDEO: PortSpec = { id: 'video', kind: 'video', accept: ['video'], need: 'required', label: 'Video' }
/** ENG-1495 — Remove background takes either media on one port. */
const MEDIA: PortSpec = { id: REMOVE_BG_MEDIA_HANDLE, kind: 'image', accept: ['image', 'video'], need: 'required', label: 'Photo or video' }
const FIRST_FRAME: PortSpec = {
  id: FIRST_FRAME_HANDLE,
  kind: 'image',
  accept: ['image'],
  need: 'optional',
  label: 'First Frame',
}
const LAST_FRAME: PortSpec = {
  id: LAST_FRAME_HANDLE,
  kind: 'image',
  accept: ['image'],
  need: 'optional',
  label: 'Last Frame',
}
const PICTURE: PortSpec = {
  id: FIRST_FRAME_HANDLE,
  kind: 'image',
  accept: ['image'],
  need: 'optional',
  label: 'Picture',
}
const PICTURE_REQUIRED: PortSpec = { ...PICTURE, need: 'required' }

function clampSlotCount(raw: number | undefined, max: number): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : DEFAULT_REFERENCE_SLOT_COUNT
  return Math.min(max, Math.max(1, n))
}

function referencePorts(
  count: number,
  opts: { accept: PortKind[]; need: Exclude<PortNeed, 'unused'>; firstNeed?: Exclude<PortNeed, 'unused'> },
): PortSpec[] {
  return Array.from({ length: count }, (_, index) => {
    const slot = index + 1
    const need = index === 0 && opts.firstNeed ? opts.firstNeed : opts.need
    return {
      id: referenceHandleId(slot),
      kind: 'image',
      accept: opts.accept,
      need,
      label: `Reference ${slot}`,
    }
  })
}

/** Max Reference slots the “+ Add another input” button may create for this cube. */
export function maxReferenceSlotsFor(data: PowerNodeData): number {
  if (data.kind === 'imageGen') {
    if (data.modelId && isImageModelId(data.modelId)) return maxReferenceImagesFor(data.modelId)
    return 10
  }
  if (data.kind === 'videoGen') {
    if (!data.modelId || !(data.modelId in AI_VIDEO_MODELS)) return 9
    const model = AI_VIDEO_MODELS[data.modelId as ModelId]
    if ('motionControl' in model && model.motionControl === true) return 0
    if ('genjutsu' in model) return model.genjutsu === 'restyle' ? 5 : 8
    if (data.modelId === 'gemini-omni-flash') return 4
    if (data.modelId === 'kling-3-0-omni') return 7
    if (data.modelId === 'wan3.0-r2v') return 5
    if (data.modelId === 'happyhorse-1.1-r2v') return HAPPYHORSE_R2V_MAX_REFERENCE_IMAGES
    // Pictures and clips share these slots. Seedance 2.5 allows 30 pictures and 10 clips (ENG-1193).
    if (data.modelId === 'seedance-2-5') {
      const limits = seedanceReferenceLimits(data.modelId)
      return limits.maxImages + limits.maxVideos
    }
    if (
      data.modelId === 'kling-3-0' ||
      data.modelId === 'kling-3-0-turbo' ||
      data.modelId.endsWith('-t2v') ||
      data.modelId.endsWith('-i2v')
    ) {
      return 0
    }
    return 9
  }
  return 0
}

export function runRequirementsFor(data: PowerNodeData): RunRequirements {
  switch (data.kind) {
    case 'prompt':
      return {
        inputs: [],
        output: 'text',
        summary: ['Type the prompt inside this box.', 'Output: text you can wire into image or video blocks.'],
        canAddReferenceSlot: false,
      }
    case 'uploadImage':
      return {
        inputs: [],
        output: 'image',
        summary: ['Add a picture with “Add image”.', 'Output: image for reference / i2v / motion appearance.'],
        canAddReferenceSlot: false,
      }
    case 'uploadVideo':
      return {
        inputs: [],
        output: 'video',
        summary: ['Add a clip with “Add video”.', 'Output: video for Seedance refs or Motion Control.'],
        canAddReferenceSlot: false,
      }
    case 'upscale':
      return {
        inputs: [VIDEO],
        output: 'video',
        summary: ['Wire in a video, then pick 1080p or 4K on the block.', 'Output: the sharper video, also saved to your library.'],
        canAddReferenceSlot: false,
      }
    case 'reframe':
      return {
        inputs: [VIDEO],
        output: 'video',
        summary: ['Wire in a video up to 10 seconds, then pick a shape on the block.', 'Output: the reframed video, also saved to your library.'],
        canAddReferenceSlot: false,
      }
    case 'removeBgImage':
    case 'removeBgVideo':
      return {
        inputs: [{ ...MEDIA, kind: data.kind === 'removeBgVideo' ? 'video' : 'image' }],
        output: data.kind === 'removeBgVideo' ? 'video' : 'image',
        summary: [
          'Wire in a photo or a video, pick what is in it, then Start.',
          'Output: the subject on a see-through background (PNG or WebM), also saved to your library.',
        ],
        canAddReferenceSlot: false,
      }
    case 'imageGen':
      return imageGenRequirements(data)
    case 'videoGen':
      return videoGenRequirements(data)
    default: {
      const _unhandled: never = data.kind
      void _unhandled
      return { inputs: [], output: 'text', summary: [], canAddReferenceSlot: false }
    }
  }
}

function imageGenRequirements(data: PowerNodeData): RunRequirements {
  if (isCharacterLockData(data)) {
    return {
      inputs: [],
      output: 'image',
      summary: [
        'Character lock: describe a made-up person in the inspector. No photo needed.',
        'It writes its own prompt: front, side and back, plus face close-ups, on one wide picture.',
        'Each Run makes 2 takes. Pick one; only that take goes on to Cyber casting.',
      ],
      canAddReferenceSlot: false,
    }
  }
  if (isScaleChartData(data)) {
    return {
      inputs: [
        { id: referenceHandleId(1), kind: 'image', accept: ['image'], need: 'required', label: 'Person' },
        { id: referenceHandleId(2), kind: 'image', accept: ['image'], need: 'required', label: 'Product' },
      ],
      output: 'image',
      summary: [
        'Scale chart: wire the person (or a Character lock) into Person and the product photo into Product.',
        'It writes its own prompt from the product’s real size and the pose.',
        'Each Run makes 2 takes. Pick one; only that take goes on to the video.',
      ],
      canAddReferenceSlot: false,
    }
  }
  const modelId = data.modelId
  const label =
    modelId && modelId in AI_IMAGE_MODELS
      ? AI_IMAGE_MODELS[modelId as ImageModelId].label
      : 'Image model'
  const maxSlots = maxReferenceSlotsFor(data)
  const slots = clampSlotCount(data.referenceSlotCount, maxSlots)
  return {
    inputs: [TEXT, ...referencePorts(slots, { accept: ['image'], need: 'optional' })],
    output: 'image',
    summary: [
      `${label}: prompt text is required to run.`,
      'Reference ports are optional — one upload or image cube per slot.',
      'Use “+ Add another input” for more references (up to the model cap).',
      'Settings (quality / size) live in the inspector.',
    ],
    canAddReferenceSlot: slots < maxSlots,
  }
}

function videoGenRequirements(data: PowerNodeData): RunRequirements {
  const modelId = data.modelId
  if (!modelId || !(modelId in AI_VIDEO_MODELS)) {
    const slots = clampSlotCount(data.referenceSlotCount, 9)
    return {
      inputs: [TEXT, ...referencePorts(slots, { accept: ['image', 'video'], need: 'optional' })],
      output: 'video',
      summary: ['Pick a video model to see exact run needs.'],
      canAddReferenceSlot: slots < 9,
    }
  }

  const model = AI_VIDEO_MODELS[modelId as ModelId]
  const label = model.label
  const motion = 'motionControl' in model && model.motionControl === true
  const frames = 'supportsFirstLastFrame' in model && model.supportsFirstLastFrame === true

  if (motion) {
    return {
      inputs: [TEXT_OPT, IMAGE, VIDEO],
      output: 'video',
      summary: [
        `${label} (Motion Control): image of the person is required.`,
        'Motion video clip is required (the moves to copy).',
        'Text prompt is optional.',
        'Inspector: faces like video/image, sound, quality.',
      ],
      canAddReferenceSlot: false,
    }
  }

  if ('genjutsu' in model) {
    const restyle = model.genjutsu === 'restyle'
    const maxSlots = restyle ? 5 : 8
    const slots = clampSlotCount(data.referenceSlotCount, maxSlots)
    return {
      inputs: [
        TEXT_OPT,
        VIDEO,
        ...referencePorts(slots, {
          accept: ['image'],
          need: 'optional',
          ...(restyle ? {} : { firstNeed: 'required' as const }),
        }),
      ],
      output: 'video',
      summary: restyle
        ? [
            'Restyle: wire a clip of at least 4 seconds.',
            'Pick a style in the inspector. The picture is the look.',
            'Extra pictures are optional, up to 5.',
            'A note is optional.',
          ]
        : [
            `${label}: wire a clip of at least 4 seconds.`,
            'Wire 1 to 8 pictures. The first picture is required.',
            'A note is optional. The look comes from the pictures.',
            ...(model.genjutsu === 'object-swap'
              ? ['The clip’s first frame should be at least about 640×640. A smaller frame is refunded if it is rejected.']
              : []),
          ],
      canAddReferenceSlot: slots < maxSlots,
    }
  }

  if (videoCanvasPorts(data.catalogId) === 'frames') {
    return {
      inputs: [
        TEXT,
        {
          id: FIRST_FRAME_HANDLE,
          kind: 'image',
          accept: ['image'],
          need: 'optional',
          label: 'First Frame',
        },
        {
          id: LAST_FRAME_HANDLE,
          kind: 'image',
          accept: ['image'],
          need: 'optional',
          label: 'Last Frame',
        },
      ],
      output: 'video',
      summary: [
        `${label}: prompt text is required to run.`,
        'First Frame and Last Frame are optional. With both empty, the clip runs from the prompt.',
        'A last frame needs a first frame.',
      ],
      canAddReferenceSlot: false,
    }
  }

  const maxSlots = maxReferenceSlotsFor(data)
  const slots = clampSlotCount(data.referenceSlotCount, maxSlots)
  /** Seedance / Omni take image + video refs; most other T2V-style cubes take stills only. */
  const mediaAccept: PortKind[] =
    modelId.startsWith('seedance') || modelId === 'kling-3-0-omni' || modelId === 'gemini-omni-flash'
      ? ['image', 'video']
      : frames || modelId.startsWith('kling')
        ? ['image']
        : ['image']

  if (modelId === 'kling-3-0') {
    return {
      inputs: [TEXT, FIRST_FRAME, LAST_FRAME],
      output: 'video',
      summary: [
        'Kling 3.0: prompt text is required to run.',
        'First Frame and Last Frame are optional. With both empty, the clip runs from the prompt.',
        'A last frame needs a first frame. Shape hides once a first frame is wired.',
      ],
      canAddReferenceSlot: false,
    }
  }

  if (modelId === 'kling-3-0-turbo') {
    return {
      inputs: [TEXT, PICTURE],
      output: 'video',
      summary: [
        'Kling 3.0 Turbo: prompt text is required to run.',
        'Picture is optional. With it empty, the clip runs from the prompt.',
        'This model has no last frame. Shape hides once a picture is wired. Sound is always on.',
      ],
      canAddReferenceSlot: false,
    }
  }

  if (modelId === 'kling-3-0-omni') {
    return {
      inputs: [
        TEXT,
        FIRST_FRAME,
        LAST_FRAME,
        ...referencePorts(slots, { accept: ['image'], need: 'optional' }),
      ],
      output: 'video',
      summary: [
        'Kling 3.0 Omni: prompt text is required to run.',
        'First Frame, Last Frame, and reference pictures are optional. With nothing wired, the clip runs from the prompt.',
        'Up to 7 reference pictures. Shape hides once a first frame is wired.',
      ],
      canAddReferenceSlot: slots < maxSlots,
    }
  }

  if (modelId === 'gemini-omni-flash') {
    return {
      inputs: [TEXT, ...referencePorts(slots, { accept: ['image'], need: 'optional' })],
      output: 'video',
      summary: [
        'Gemini Omni Flash: prompt text is required to run.',
        'Reference pictures are optional, up to 4. With none wired, the clip runs from the prompt.',
        'Length is about 10 seconds and quality is 720p.',
      ],
      canAddReferenceSlot: slots < maxSlots,
    }
  }

  if (
    (modelId.startsWith('happyhorse') || modelId.startsWith('wan')) &&
    !model.requiresImage &&
    !model.requiresReferences
  ) {
    return {
      inputs: [TEXT, PICTURE],
      output: 'video',
      summary: [
        `${label}: prompt text is required to run.`,
        'Picture is optional. With it empty, the clip runs from the prompt and shape stays available.',
        'A picture becomes the start frame and hides shape.',
      ],
      canAddReferenceSlot: false,
    }
  }

  if (videoCanvasPorts(data.catalogId) === 'reference') {
    return {
      inputs: [TEXT, ...referencePorts(slots, { accept: ['image', 'video'], need: 'optional' })],
      output: 'video',
      summary: [
        `${model.provider === 'minimax' ? label : 'Seedance 2.5 Reference'}: prompt text is required to run.`,
        'Wire at least one picture or clip into a Reference port.',
        'Use “+ Add another input” when you need more references.',
      ],
      canAddReferenceSlot: slots < maxSlots,
    }
  }

  if (model.requiresImage) {
    if (modelId.startsWith('happyhorse') || modelId.startsWith('wan')) {
      return {
        inputs: [TEXT_OPT, PICTURE_REQUIRED],
        output: 'video',
        summary: [
          `${label}: a start picture is required.`,
          'Text prompt is optional. Shape follows the picture.',
        ],
        canAddReferenceSlot: false,
      }
    }
    return {
      inputs: [
        TEXT_OPT,
        ...referencePorts(slots, { accept: ['image'], need: 'optional', firstNeed: 'required' }),
      ],
      output: 'video',
      summary: [
        `${label} (image → video): Reference 1 (start image) is required.`,
        'Text prompt is optional but recommended.',
        'Use “+ Add another input” for extra stills when the model allows.',
      ],
      canAddReferenceSlot: slots < maxSlots,
    }
  }

  if (model.requiresReferences) {
    const accept: PortKind[] = modelId === 'wan3.0-r2v' ? ['image', 'video'] : ['image']
    return {
      inputs: [
        TEXT_OPT,
        ...referencePorts(slots, { accept, need: 'optional', firstNeed: 'required' }),
      ],
      output: 'video',
      summary: [
        `${label} (reference → video): at least one reference image is required.`,
        'Wire Upload image (or another image cube) into a Reference port.',
        'Text prompt is optional but recommended.',
      ],
      canAddReferenceSlot: slots < maxSlots,
    }
  }

  // Multimodal / T2V-style: prompt required; references optional
  const summary = [`${label}: prompt text is required to run.`]
  if (mediaAccept.includes('image')) {
    summary.push('Reference ports optional — one image or clip per slot (model-dependent).')
  }
  if (mediaAccept.includes('video')) {
    summary.push('Wire Upload video into a Reference slot for Seedance multimodal / Omni.')
  }
  if (modelId.startsWith('happyhorse') || modelId.startsWith('wan')) {
    summary.push('Switch Mode in the inspector for Text / Image / Reference — required ports change with mode.')
  }
  summary.push('Use “+ Add another input” when you need more references.')

  return {
    inputs: [TEXT, ...referencePorts(slots, { accept: mediaAccept, need: 'optional' })],
    output: 'video',
    summary,
    canAddReferenceSlot: slots < maxSlots,
  }
}

/**
 * Port colours as inline styles so React Flow cannot paint them black.
 * They read the theme tokens: A47 uses the Figma port colours, Live keeps sky / emerald / amber.
 */
export const PORT_HEX: Record<PortKind, string> = {
  text: 'hsl(var(--port-text, 198.6 88.7% 48.4%))',
  image: 'hsl(var(--port-image, 160.1 84.1% 39.4%))',
  video: 'hsl(var(--port-video, 37.7 92.1% 50.2%))',
}

/**
 * Port colours for port NAMES (text), where they must reach 4.5:1 on the canvas.
 * Only video differs: A47's #D9735F is 4.85:1 at best, so names use the lighter `--port-video-text`.
 */
export const PORT_TEXT_HEX: Record<PortKind, string> = {
  text: PORT_HEX.text,
  image: PORT_HEX.image,
  video: 'hsl(var(--port-video-text, var(--port-video, 37.7 92.1% 50.2%)))',
}

export const PORT_LEGEND: { kind: PortKind; label: string; hint: string }[] = [
  { kind: 'text', label: 'Text', hint: 'Prompt words' },
  { kind: 'image', label: 'Reference', hint: 'Picture / clip ref' },
  { kind: 'video', label: 'Video', hint: 'Motion clip (Motion Control)' },
]
