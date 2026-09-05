import sharp from 'sharp'
import type { CarouselRenderInput, CarouselRenderSlide } from './carousel-render-contract'
import type {
  CarouselEditableSourceBinding,
  CarouselEditableSourceField,
} from './carousel-editable-reconstruction'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'
import {
  parseEditableCarouselManifest,
  type EditableCarouselBox,
  type EditableCarouselElement,
  type EditableCarouselManifest,
} from './editable-carousel-manifest'
import {
  DEFAULT_CAROUSEL_LOGO_BOX,
  carouselBoxInside,
  resolveCarouselSafeAreaContract,
  type CarouselSafeAreaContract,
  type CarouselTextSlotName,
} from './carousel-safe-areas'
import { isNativeCarouselDecoration } from './create-carousel-clean-plate'

type Component = ReferenceSlideAnalysis['components'][number]

interface CanonicalField {
  field: Exclude<CarouselEditableSourceField, 'logo' | 'progress'>
  value: string
}

export interface ReconciledCarouselSlide {
  bindings: CarouselEditableSourceBinding[]
  manifest: EditableCarouselManifest
  reasonCodes: string[]
}

function parseHex(value: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim())
  if (!match) return null
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ]
}

function relativeLuminance(rgb: [number, number, number]): number {
  const channels = rgb.map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

function contrastRatio(foreground: string, background: [number, number, number]): number {
  const parsed = parseHex(foreground)
  if (!parsed) return 0
  const foregroundLuminance = relativeLuminance(parsed)
  const backgroundLuminance = relativeLuminance(background)
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
}

async function backgroundSamples(
  image: Buffer,
  box: EditableCarouselBox,
  canvas: { width: number; height: number },
): Promise<Array<[number, number, number]>> {
  const left = Math.max(0, Math.min(canvas.width - 1, Math.floor(box.x * canvas.width)))
  const top = Math.max(0, Math.min(canvas.height - 1, Math.floor(box.y * canvas.height)))
  const width = Math.max(1, Math.min(canvas.width - left, Math.ceil(box.width * canvas.width)))
  const height = Math.max(1, Math.min(canvas.height - top, Math.ceil(box.height * canvas.height)))
  const normalized = await sharp(image).resize(canvas.width, canvas.height, { fit: 'fill' }).png().toBuffer()
  const sampled = await sharp(normalized)
    .extract({ left, top, width, height })
    .resize(6, 6, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const colors: Array<[number, number, number]> = []
  for (let index = 0; index < sampled.data.length; index += sampled.info.channels) {
    colors.push([sampled.data[index], sampled.data[index + 1], sampled.data[index + 2]])
  }
  return colors
}

function lowerContrastPercentile(color: string, samples: Array<[number, number, number]>): number {
  const ratios = samples.map((sample) => contrastRatio(color, sample)).sort((left, right) => left - right)
  return ratios[Math.floor(Math.max(0, ratios.length - 1) * 0.2)] ?? 0
}

export async function ensureEditableManifestContrast(params: {
  manifest: EditableCarouselManifest
  cleanBackground: Buffer
  input: CarouselRenderInput
}): Promise<EditableCarouselManifest> {
  const elements = await Promise.all(params.manifest.elements.map(async (element) => {
    if (element.type !== 'text') return element
    const samples = await backgroundSamples(params.cleanBackground, element.box, params.manifest.canvas)
    const minimum = element.fontSizePx >= 32 || (element.fontSizePx >= 24 && element.fontWeight >= 700) ? 3 : 4.5
    const candidates = [...new Set([
      element.color,
      params.input.theme.foreground,
      params.input.theme.accent,
      '#ffffff',
      '#000000',
    ].filter((value) => parseHex(value) != null))]
    const ranked = candidates
      .map((color) => ({ color, contrast: lowerContrastPercentile(color, samples) }))
      .sort((left, right) => right.contrast - left.contrast)
    const current = ranked.find((candidate) => candidate.color.toLocaleLowerCase() === element.color.toLocaleLowerCase())
    if ((current?.contrast ?? 0) >= minimum) return element
    const replacement = ranked.find((candidate) => candidate.contrast >= minimum)
    if (!replacement) {
      return { ...element, warnings: [...element.warnings, 'Text/background contrast could not be guaranteed.'] }
    }
    return {
      ...element,
      color: replacement.color,
      spans: element.spans.map((span) => span.color ? { ...span, color: replacement.color } : span),
      warnings: [...element.warnings, `Text colour adjusted for contrast (${replacement.contrast.toFixed(2)}:1).`],
    }
  }))
  return parseEditableCarouselManifest({ ...params.manifest, elements })
}

function normalizedTokens(value: string | undefined): string[] {
  return (value ?? '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
}

function similarity(left: string | undefined, right: string): number {
  const a = normalizedTokens(left)
  const b = normalizedTokens(right)
  if (a.length === 0 || b.length === 0) return 0
  const aSet = new Set(a)
  const bSet = new Set(b)
  const intersection = [...aSet].filter((token) => bSet.has(token)).length
  const union = new Set([...a, ...b]).size
  const containment = intersection / Math.max(1, Math.min(aSet.size, bSet.size))
  const jaccard = intersection / Math.max(1, union)
  return Math.min(1, containment * 0.7 + jaccard * 0.3)
}

function fieldCandidates(slide: CarouselRenderSlide): CanonicalField[] {
  return [
    { field: 'headline' as const, value: slide.headline },
    { field: 'body' as const, value: slide.body ?? '' },
    { field: 'eyebrow' as const, value: slide.eyebrow ?? '' },
    { field: 'dateLabel' as const, value: slide.dateLabel ?? '' },
    { field: 'sourceLine' as const, value: slide.sourceLine ?? '' },
    { field: 'attribution' as const, value: slide.attribution ?? '' },
  ].filter((candidate) => candidate.value.trim().length > 0)
}

function rolePrior(component: Component, field: CanonicalField['field']): number {
  if (component.semantic === 'date_badge' && field === 'dateLabel') return 0.55
  if (component.semantic === 'source_footer' && field === 'sourceLine') return 0.55
  if (component.contentSemantic?.kind === 'date' && field === 'dateLabel') return 0.45
  if (component.contentSemantic?.kind === 'source_attribution' && field === 'sourceLine') return 0.45
  if (component.role === 'headline' && field === 'headline') return 0.42
  if (component.role === 'headline' && field === 'eyebrow') return 0.2
  if (component.role === 'body' && field === 'body') return 0.4
  if (component.role === 'body' && field === 'attribution') return 0.22
  if (component.role === 'footer' && field === 'sourceLine') return 0.42
  if (component.role === 'pill' && field === 'dateLabel') return 0.22
  return 0
}

function componentText(component: Component): string | undefined {
  return component.text ?? component.contentSemantic?.canonicalValue
}

export function bindDetectedCarouselComponents(
  analysis: ReferenceSlideAnalysis,
  slide: CarouselRenderSlide,
): CarouselEditableSourceBinding[] {
  const candidates = fieldCandidates(slide)
  const bindings: CarouselEditableSourceBinding[] = []

  analysis.components.forEach((component, componentIndex) => {
    if (component.role === 'logo' || component.semantic === 'brand_mark') {
      bindings.push({ componentIndex, sourceField: 'logo', confidence: component.evidence.confidence })
      return
    }
    if (component.role === 'progress') {
      bindings.push({ componentIndex, sourceField: 'progress', confidence: component.evidence.confidence })
      return
    }
    if (!['headline', 'body', 'footer', 'pill'].includes(component.role) || component.textPresent === false) return

    const ranked = candidates
      .map((candidate) => ({
        candidate,
        score: Math.min(1, similarity(componentText(component), candidate.value) * 0.68
          + rolePrior(component, candidate.field)
          + component.evidence.confidence * 0.1),
      }))
      .sort((left, right) => right.score - left.score)
    const best = ranked[0]
    if (best && best.score >= 0.42) {
      bindings.push({ componentIndex, sourceField: best.candidate.field, confidence: best.score })
    }
  })

  return bindings
}

function unionBoxes(boxes: EditableCarouselBox[]): EditableCarouselBox {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.map((box) => box.y + box.height))
  return {
    x: Math.max(0, x),
    y: Math.max(0, y),
    width: Math.min(1 - x, right - x),
    height: Math.min(1 - y, bottom - y),
  }
}

/** Which resolved text slot a reconstructed field belongs to, when it has one. */
function slotNameFor(field: CarouselEditableSourceField): CarouselTextSlotName | null {
  if (field === 'headline') return 'headline'
  if (field === 'body') return 'body'
  if (field === 'eyebrow') return 'eyebrow'
  if (field === 'sourceLine' || field === 'attribution') return 'footer'
  return null
}

function fallbackTextBox(
  field: CarouselEditableSourceField,
  contract: CarouselSafeAreaContract,
): EditableCarouselBox {
  const slot = slotNameFor(field)
  // A field the scan missed falls back to the RESOLVED slot, not a hardcoded guess that could
  // sit outside the safe area the render was held to.
  if (slot && contract.slots[slot].box.height > 0) return contract.slots[slot].box
  if (field === 'progress') return { x: 0.82, y: 0.045, width: 0.12, height: 0.035 }
  if (field === 'dateLabel') return { x: 0.08, y: 0.09, width: 0.5, height: 0.04 }
  return contract.slots.headline.box
}

/**
 * A detection rectangle is the source of truth for WHERE the AI actually set the text — the
 * editable layer sits on top of that artwork, so moving a box would peel the text off its own
 * design. What it must not do is claim the whole canvas: an over-broad union covers imagery and
 * turns a headline into a picture-sized text frame in Canva. Only that case is clipped back.
 */
const OVERBROAD_DETECTION_RATIO = 1.6

function narrowDetectionToSlot(
  detected: EditableCarouselBox,
  field: CarouselEditableSourceField,
  contract: CarouselSafeAreaContract,
): { box: EditableCarouselBox; narrowed: boolean } {
  const slot = slotNameFor(field)
  if (!slot) return { box: detected, narrowed: false }
  const intended = contract.slots[slot].box
  const intendedArea = intended.width * intended.height
  if (intendedArea <= 0) return { box: detected, narrowed: false }
  if (detected.width * detected.height <= intendedArea * OVERBROAD_DETECTION_RATIO) {
    return { box: detected, narrowed: false }
  }
  const x = Math.max(detected.x, intended.x)
  const y = Math.max(detected.y, intended.y)
  const width = Math.min(detected.x + detected.width, intended.x + intended.width) - x
  const height = Math.min(detected.y + detected.height, intended.y + intended.height) - y
  return width > 0 && height > 0
    ? { box: { x, y, width, height }, narrowed: true }
    : { box: intended, narrowed: true }
}

function fieldValue(
  field: CarouselEditableSourceField,
  slide: CarouselRenderSlide,
  _total: number,
  observedProgressText?: string,
): string {
  if (field === 'progress') return observedProgressText?.trim() ?? ''
  if (field === 'headline') return slide.headline
  if (field === 'body') return slide.body ?? ''
  if (field === 'eyebrow') return slide.eyebrow ?? ''
  if (field === 'dateLabel') return slide.dateLabel ?? ''
  if (field === 'sourceLine') return slide.sourceLine ?? ''
  if (field === 'attribution') return slide.attribution ?? ''
  return ''
}

function familyFor(component: Component | undefined, input: CarouselRenderInput, field: CarouselEditableSourceField): string {
  if (field === 'headline') return input.theme.headingFont
  if (field === 'eyebrow' || field === 'progress' || field === 'dateLabel') {
    return input.theme.accentFont ?? input.theme.bodyFont
  }
  if (component?.typography?.family === 'serif' && input.theme.headingFont.toLocaleLowerCase().includes('serif')) {
    return input.theme.headingFont
  }
  return input.theme.bodyFont
}

function textElement(params: {
  field: CarouselEditableSourceField
  slide: CarouselRenderSlide
  total: number
  components: Component[]
  box: EditableCarouselBox
  input: CarouselRenderInput
}): EditableCarouselElement | null {
  const observedProgress = params.field === 'progress'
    ? params.components.find((component) => component.text?.trim())?.text
    : undefined
  const value = fieldValue(params.field, params.slide, params.total, observedProgress)
  if (!value) return null
  const component = [...params.components].sort((left, right) =>
    right.evidence.confidence - left.evidence.confidence,
  )[0]
  const typography = component?.typography
  const colorSemantics = component?.colorSemantics
  const baseColor = colorSemantics?.baseColor ?? typography?.color ?? (
    params.field === 'eyebrow' || params.field === 'progress' ? params.input.theme.accent : params.input.theme.foreground
  )
  const observedEmphasis = colorSemantics?.observedRuns.find((run) => run.role === 'emphasis')
  const emphasisText = observedEmphasis?.text
  const emphasisAt = emphasisText
    ? value.toLocaleLowerCase().indexOf(emphasisText.toLocaleLowerCase())
    : -1
  const spans = emphasisAt >= 0 && observedEmphasis
    ? [
        { text: value.slice(0, emphasisAt) },
        { text: value.slice(emphasisAt, emphasisAt + emphasisText!.length), color: observedEmphasis.color },
        { text: value.slice(emphasisAt + emphasisText!.length) },
      ].filter((span) => span.text.length > 0)
    : []
  const defaultSize = params.field === 'headline' ? 64
    : params.field === 'body' ? 30
      : params.field === 'progress' || params.field === 'sourceLine' ? 18
        : 23
  return {
    id: `slide-${params.slide.position}-${params.field}`,
    name: params.field === 'progress' ? 'Slide counter' : params.field,
    type: 'text',
    box: params.box,
    zIndex: params.field === 'headline' ? 30 : params.field === 'body' ? 31 : 32,
    locked: false,
    origin: component ? 'detected' : 'inferred',
    confidence: component?.evidence.confidence,
    warnings: component ? [] : ['Position inferred because the final-output scan missed this field.'],
    text: value,
    spans,
    color: baseColor,
    fontFamily: familyFor(component, params.input, params.field),
    requestedFontSizePx: typography?.sizePx ?? defaultSize,
    fontSizePx: typography?.sizePx ?? defaultSize,
    fontWeight: typography?.weight ?? (params.field === 'headline' ? 700 : 500),
    lineHeight: typography?.lineHeight ?? (params.field === 'headline' ? 1.05 : 1.2),
    align: component?.align ?? 'left',
    paddingPx: component?.role === 'pill' ? 8 : 0,
    borderRadiusPx: component?.role === 'pill' ? component.cornerRadiusPx ?? 999 : 0,
    maxLines: component?.lineCount && component.lineCount > 0 ? component.lineCount : undefined,
  }
}

function safeLogoBox(component: Component | undefined): EditableCarouselBox {
  const box = component?.box
  if (!component || !box || box.width * box.height < 0.002 || component.evidence.confidence < 0.7) {
    return DEFAULT_CAROUSEL_LOGO_BOX
  }
  return box
}

export function compilePostRenderEditableManifest(params: {
  input: CarouselRenderInput
  slide: CarouselRenderSlide
  total: number
  analysis: ReferenceSlideAnalysis
  cleanBackgroundUrl: string
  primaryMedia?: {
    url: string
    box: EditableCarouselBox
    fit: 'cover' | 'contain'
    confidence: number
  }
  sourceVariantId: string
}): ReconciledCarouselSlide {
  const bindings = bindDetectedCarouselComponents(params.analysis, params.slide)
  const reasonCodes = new Set<string>()
  const safeArea = resolveCarouselSafeAreaContract({
    profile: params.input.styleProfile,
    slide: params.slide,
    canvas: { width: params.input.width, height: params.input.height },
    hasBrandMark: Boolean(params.input.theme.brandMarkUrl?.trim()),
    copySample: `${params.slide.headline} ${params.slide.body ?? ''}`,
  })
  const elements: EditableCarouselElement[] = [{
    id: `slide-${params.slide.position}-clean-background`,
    name: 'Clean generated background',
    type: 'image',
    src: params.cleanBackgroundUrl,
    box: { x: 0, y: 0, width: 1, height: 1 },
    zIndex: 0,
    locked: false,
    origin: 'detected',
    warnings: [],
    fit: 'fill',
    objectPosition: '50% 50%',
    alt: params.slide.headline,
  }]

  if (params.primaryMedia) {
    elements.push({
      id: `slide-${params.slide.position}-primary-media`,
      name: 'Primary media',
      type: 'image',
      src: params.primaryMedia.url,
      box: params.primaryMedia.box,
      zIndex: 10,
      locked: false,
      origin: 'detected',
      confidence: params.primaryMedia.confidence,
      warnings: [],
      fit: params.primaryMedia.fit,
      objectPosition: '50% 50%',
      alt: params.slide.headline,
    })
  }

  const decorativeElements: EditableCarouselElement[] = params.analysis.components.flatMap((component, index) => {
    if (!isNativeCarouselDecoration(component)) return []
    if (component.role === 'divider') {
      return [{
        id: `slide-${params.slide.position}-divider-${index}`,
        name: 'Detected divider',
        type: 'rectangle' as const,
        box: component.box,
        zIndex: 20,
        locked: false,
        origin: 'detected' as const,
        confidence: component.evidence.confidence,
        warnings: [],
        fill: component.fillColor ?? component.strokeColor ?? params.input.theme.accent,
        borderRadiusPx: component.cornerRadiusPx ?? 0,
      }]
    }
    if (component.role !== 'pill') return []
    const isOutline = component.fillMode === 'outline' || Boolean(component.strokeColor && !component.fillColor)
    return [{
      id: `slide-${params.slide.position}-pill-${index}`,
      name: 'Detected pill container',
      type: 'rectangle' as const,
      box: component.box,
      zIndex: 21,
      locked: false,
      origin: 'detected' as const,
      confidence: component.evidence.confidence,
      warnings: [],
      ...(isOutline ? {} : { fill: component.fillColor ?? params.input.theme.accent }),
      ...(isOutline ? {
        strokeColor: component.strokeColor ?? component.fillColor ?? component.typography?.color ?? params.input.theme.accent,
        strokeWidthPx: component.strokeWidthPx ?? 2,
      } : {}),
      borderRadiusPx: component.cornerRadiusPx ?? 999,
    }]
  })
  elements.push(...decorativeElements)

  const fieldOrder: CarouselEditableSourceField[] = [
    'eyebrow', 'dateLabel', 'headline', 'body', 'attribution', 'sourceLine', 'progress',
  ]
  for (const field of fieldOrder) {
    const fieldBindings = bindings.filter((binding) => binding.sourceField === field)
    const components = fieldBindings.map((binding) => params.analysis.components[binding.componentIndex]).filter(Boolean)
    if (field === 'progress' && components.length === 0) continue
    const observedProgress = field === 'progress'
      ? components.find((component) => component.text?.trim())?.text
      : undefined
    const value = fieldValue(field, params.slide, params.total, observedProgress)
    if (!value) continue
    const required = field === 'headline' || (field === 'body' && Boolean(params.slide.body))
    if (components.length === 0 && required) {
      reasonCodes.add(`required_${field}_geometry_missing`)
    }
    const detected = components.length > 0
      ? narrowDetectionToSlot(unionBoxes(components.map((component) => component.box)), field, safeArea)
      : { box: fallbackTextBox(field, safeArea), narrowed: false }
    if (detected.narrowed) reasonCodes.add(`${field}_detection_box_narrowed_to_slot`)
    // The AI was told the safe area as a hard constraint. Text landing outside it is evidence the
    // generator broke that rule — surfaced here, never silently corrected onto clean artwork.
    if (slotNameFor(field) && !carouselBoxInside(detected.box, safeArea.safeArea)) {
      reasonCodes.add(`${field}_outside_safe_area`)
    }
    const element = textElement({
      field, slide: params.slide, total: params.total, components, box: detected.box, input: params.input,
    })
    if (element) elements.push(element)
  }

  const logoComponent = bindings
    .filter((binding) => binding.sourceField === 'logo')
    .sort((left, right) => right.confidence - left.confidence)
    .map((binding) => params.analysis.components[binding.componentIndex])
    .find(Boolean)
  if (params.input.theme.brandMarkUrl?.trim()) {
    elements.push({
      id: `slide-${params.slide.position}-logo`,
      name: 'Workspace primary logo',
      type: 'image',
      src: params.input.theme.brandMarkStoragePath
        ? `a47-brand-asset:${encodeURIComponent(params.input.theme.brandMarkStoragePath)}`
        : params.input.theme.brandMarkUrl,
      box: safeLogoBox(logoComponent),
      zIndex: 40,
      locked: false,
      origin: logoComponent ? 'detected' : 'inferred',
      confidence: logoComponent?.evidence.confidence,
      warnings: logoComponent ? [] : ['Logo position inferred because the final-output scan missed it.'],
      fit: 'contain',
      objectPosition: '50% 50%',
      alt: `${params.input.theme.brandName} logo`,
    })
  } else {
    reasonCodes.add('workspace_logo_missing')
  }

  const manifest: EditableCarouselManifest = parseEditableCarouselManifest({
    manifestVersion: 1,
    revision: 1,
    canvas: { width: params.input.width, height: params.input.height, background: params.input.theme.background },
    provenance: {
      fixture: 'post_render_reconstruction_v1',
      sourceVariantId: params.sourceVariantId,
      sourceMethod: 'ai_reference',
    },
    elements,
  })
  return { bindings, manifest, reasonCodes: [...reasonCodes] }
}
