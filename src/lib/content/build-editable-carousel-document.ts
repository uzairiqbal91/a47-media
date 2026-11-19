import type { CarouselRenderInput } from './carousel-render-contract'
import type { CarouselRenderVariant } from './carousel-render-variants'
import type { CarouselTypographyResolution } from './carousel-typography-resolution'
import {
  resolveCarouselReferenceEntry,
  resolveCarouselSlideTextSlots,
} from './carousel-style-profile'
import {
  clampBoxToCarouselSafeArea,
  DEFAULT_CAROUSEL_LOGO_BOX,
  resolveCarouselSafeAreaContract,
} from './carousel-safe-areas'
import { logoObjectPosition, logoPlacementBox } from '@/lib/brand/logo-placement'
import {
  parseEditableCarouselDocument,
  parseEditableCarouselManifest,
  type EditableCarouselDocument,
  type EditableCarouselElement,
} from './editable-carousel-manifest'
import { readCarouselEditableReconstruction } from './carousel-editable-reconstruction'
import { seedreamCanvaManifestFor } from './carousel-seedream-canva'
import { repairEditableManifestTextGeometry } from './reconstruct-ai-carousel-slide'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/storage-buckets'
import type { EditableCarouselManifest } from './editable-carousel-manifest'

/**
 * ENG-979 review, round 2 — a stored reconstruction keeps the logo layer's src as it was at render
 * time. For a logo the operator attached in chat that is a signed chat-upload URL, and chat uploads
 * are deleted after about a day: the export's asset check would then fail the WHOLE export. The layer
 * takes this export's freshly signed copy instead, and is left out when the upload is gone (the logo
 * is still stamped in the slide's picture).
 */
export function withCurrentChatLogo(
  manifest: EditableCarouselManifest,
  theme: Pick<CarouselRenderInput['theme'], 'brandMarkUrl' | 'operatorLogo'>,
): EditableCarouselManifest {
  const chatUpload = `/storage/v1/object/sign/${TRANSIENT_ATTACHMENT_BUCKET}/`
  const isChatLogo = (element: EditableCarouselManifest['elements'][number]) =>
    element.type === 'image' && element.id.endsWith('-logo') && element.src.includes(chatUpload)
  if (!manifest.elements.some(isChatLogo)) return manifest
  const fresh = theme.operatorLogo ? theme.brandMarkUrl?.trim() : undefined
  return {
    ...manifest,
    elements: fresh
      ? manifest.elements.map((element) => (isChatLogo(element) ? { ...element, src: fresh } : element))
      : manifest.elements.filter((element) => !isChatLogo(element)),
  }
}

const DEFAULT_MEDIA_BOX = { x: 0, y: 0, width: 1, height: 0.67 }
const DEFAULT_PANEL_BOX = { x: 0, y: 0.62, width: 1, height: 0.38 }

function highlightSpans(text: string, phrase: string | undefined, accent: string) {
  if (!phrase) return []
  const at = text.toLocaleLowerCase().indexOf(phrase.toLocaleLowerCase())
  if (at < 0) return []
  return [
    { text: text.slice(0, at) },
    { text: text.slice(at, at + phrase.length), color: accent },
    { text: text.slice(at + phrase.length) },
  ].filter((span) => span.text.length > 0)
}

function selectedReferenceLayout(
  input: CarouselRenderInput,
  slide: CarouselRenderInput['slides'][number],
) {
  return resolveCarouselReferenceEntry(input.styleProfile, slide)?.layout
}

function primaryFontFamily(value: string): string {
  return value.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '') || value
}

function fontWidthFactor(fontFamily: string, fontWeight: number): number {
  const normalized = fontFamily.toLocaleLowerCase()
  const base = normalized.includes('condensed') || normalized.includes('bebas')
    ? 0.46
    : normalized.includes('serif') || normalized.includes('newsreader')
      ? 0.53
      : 0.56
  return base + (fontWeight >= 700 ? 0.02 : 0)
}

/** Conservatively refit editable copy using the font that the PPTX actually requests. */
export function fitEditableTextSize(params: {
  text: string
  fontFamily: string
  fontWeight: number
  requestedSizePx: number
  lineHeight: number
  maxLines?: number
  box: { width: number; height: number }
  canvas: { width: number; height: number }
}): number {
  const widthPx = params.box.width * params.canvas.width
  const heightPx = params.box.height * params.canvas.height
  const words = params.text.trim().split(/\s+/).filter(Boolean)
  const factor = fontWidthFactor(params.fontFamily, params.fontWeight)
  const minimum = Math.min(params.requestedSizePx, 12)

  for (let size = params.requestedSizePx; size >= minimum; size -= 1) {
    let lines = 1
    let lineWidth = 0
    for (const word of words) {
      const wordWidth = word.length * size * factor
      const spaceWidth = lineWidth > 0 ? size * factor : 0
      if (lineWidth > 0 && lineWidth + spaceWidth + wordWidth > widthPx) {
        lines += 1
        lineWidth = wordWidth
      } else {
        lineWidth += spaceWidth + wordWidth
      }
    }
    if ((!params.maxLines || lines <= params.maxLines) && lines * size * params.lineHeight <= heightPx) {
      return size
    }
  }
  return minimum
}

/**
 * ENG-847 — the box a slide's logo was stamped in and the edge it hugs, as `render-html-carousel`
 * records it (`layout_metrics[].logoStamp`). Null for a variant rendered before it was recorded.
 */
function stampedLogoFrom(value: unknown): { box: { x: number; y: number; width: number; height: number }; objectPosition: string } | null {
  const record = value as { box?: Record<string, unknown>; alignX?: unknown; alignY?: unknown } | null | undefined
  const box = record?.box
  if (!box) return null
  const { x, y, width, height } = box
  if (![x, y, width, height].every((part) => typeof part === 'number' && Number.isFinite(part))) return null
  if ((width as number) <= 0 || (height as number) <= 0) return null
  const px = record?.alignX === 'left' ? '0%' : record?.alignX === 'right' ? '100%' : '50%'
  const py = record?.alignY === 'top' ? '0%' : record?.alignY === 'bottom' ? '100%' : '50%'
  return {
    box: { x: x as number, y: y as number, width: width as number, height: height as number },
    objectPosition: `${px} ${py}`,
  }
}

export function buildEditableCarouselDocument(params: {
  input: CarouselRenderInput
  variant: Pick<CarouselRenderVariant, 'id' | 'method' | 'imageUrls'> & { renderMetadata?: Record<string, unknown> }
  /** Export only these slide positions (a per-slide Canva download). All slides when omitted. */
  positions?: number[]
}): EditableCarouselDocument {
  const { input, variant } = params
  const reasonCodes = new Set<string>()
  const warnings = new Set<string>()
  const reconstruction = variant.method === 'ai_reference'
    ? readCarouselEditableReconstruction(variant.renderMetadata)
    : null
  const slides = input.slides.flatMap((slide, index) => (
    params.positions && !params.positions.includes(slide.position) ? [] : [{ slide, index }]
  )).map(({ slide, index }) => {
    // ENG-698: a slide prepared per slide (Seedream layers, or its GPT Image 2 fallback) already
    // has measured, pixel-placed layers, so it wins over the whole-carousel scan.
    const seedream = variant.method === 'ai_reference'
      ? seedreamCanvaManifestFor(variant.renderMetadata, slide.position)
      : null
    if (seedream) {
      try {
        return withCurrentChatLogo(parseEditableCarouselManifest(seedream), input.theme)
      } catch {
        reasonCodes.add('seedream_canva_manifest_invalid')
      }
    }
    const reconstructed = reconstruction?.slides.find((candidate) => candidate.position === slide.position)
    if ((reconstructed?.status === 'ready' || reconstructed?.status === 'partial') && reconstructed.manifest) {
      try {
        const manifest = parseEditableCarouselManifest(reconstructed.manifest)
        const contract = resolveCarouselSafeAreaContract({
          profile: input.styleProfile,
          slide,
          canvas: { width: input.width, height: input.height },
          hasBrandMark: Boolean(input.theme.brandMarkUrl?.trim()),
          logoPlacement: input.theme.logoPlacement,
          copySample: `${slide.headline} ${slide.body ?? ''}`,
        })
        const repaired = repairEditableManifestTextGeometry({ manifest, contract })
        for (const reason of repaired.reasonCodes) {
          reasonCodes.add(reason)
          warnings.add(reason)
        }
        if (reconstructed.status === 'partial') {
          reasonCodes.add('post_render_reconstruction_partial')
          for (const reason of reconstructed.reasonCodes) warnings.add(reason)
        }
        return withCurrentChatLogo(repaired.manifest, input.theme)
      } catch {
        reasonCodes.add('post_render_reconstruction_invalid')
      }
    }
    // U4: the satori renderer persists each slide's CLEAN text-free background and records it on
    // layout metrics. It is DURABLE (uploaded public URL) where resolvedImageUrl is ephemeral
    // (data URLs never persisted), so stored_only exports prefer it — the flattened-artwork
    // fallback remains only for legacy/ai_reference variants.
    const metricsList = Array.isArray(variant.renderMetadata?.layout_metrics)
      ? variant.renderMetadata.layout_metrics as Array<Record<string, unknown>>
      : []
    const storedMetric = metricsList.find((candidate) => Number(candidate?.position) === slide.position)
    const persistedBackground = typeof storedMetric?.backgroundUrl === 'string'
      ? storedMetric.backgroundUrl.trim() || undefined
      : undefined
    // ENG-2064 — a template (backup) slide records the STYLE reference it was drawn from: its layout
    // and text boxes come from that one, not one re-picked by slide class (the render does the same).
    const storedReference = storedMetric?.referencePosition
    const routedSlide = typeof storedReference === 'number' && Number.isInteger(storedReference)
      ? { ...slide, routedReferencePosition: storedReference }
      : slide
    const layout = selectedReferenceLayout(input, routedSlide)
    const { headline, body } = resolveCarouselSlideTextSlots(input.styleProfile, routedSlide)
    // ENG-416: the export ships the SAME resolved geometry the renderer painted. Every editable
    // text box below is clamped inside the safe area, so a Canva/PowerPoint import cannot carry a
    // box the render never used.
    const safeArea = resolveCarouselSafeAreaContract({
      profile: input.styleProfile,
      slide: routedSlide,
      canvas: { width: input.width, height: input.height },
      hasBrandMark: Boolean(input.theme.brandMarkUrl?.trim()),
      logoPlacement: input.theme.logoPlacement,
      copySample: `${slide.headline} ${slide.body ?? ''}`,
    })
    const headlineBox = safeArea.slots.headline.box
    const bodyBox = safeArea.slots.body.box
    const variantSlides = Array.isArray(variant.renderMetadata?.slides) ? variant.renderMetadata.slides : []
    const storedSlide = variantSlides[index] && typeof variantSlides[index] === 'object'
      ? variantSlides[index] as Record<string, unknown>
      : undefined
    const storedTypography = storedSlide?.typography_resolution as CarouselTypographyResolution | undefined
    const detectedHeadingFont = storedTypography?.detected.familyCategory ?? primaryFontFamily(input.theme.headingFont)
    // New variants export the same resolved family used by generation. Legacy variants preserve
    // their previous raw-family behavior so existing selected outputs remain exportable.
    const selectedHeadingFont = storedTypography?.selected.family
      ?? input.theme.headingFontResolvedName
      ?? primaryFontFamily(input.theme.headingFont)
    const headingSubstituted = storedTypography
      ? storedTypography.compatibility !== 'exact'
      : detectedHeadingFont.toLocaleLowerCase() !== selectedHeadingFont.toLocaleLowerCase()
    if (headingSubstituted) warnings.add('heading_font_substitution')
    const cleanPhoto = slide.resolvedImageUrl?.trim()
    const selectedAiArtwork = variant.method === 'ai_reference' ? variant.imageUrls[index]?.trim() : undefined
    const useFlattenedFallback = !cleanPhoto && !persistedBackground && Boolean(selectedAiArtwork)
    if (!cleanPhoto && !persistedBackground) reasonCodes.add('clean_source_photo_missing')
    if (useFlattenedFallback) warnings.add('flattened_ai_artwork_used_as_export_fallback')
    if (!input.theme.brandMarkUrl?.trim()) reasonCodes.add('workspace_logo_missing')
    if (layout && layout.confidence < 0.7) reasonCodes.add('layout_confidence_low')
    for (const warning of layout?.warnings ?? []) warnings.add(warning)

    const mediaBox = layout?.mediaBox ?? DEFAULT_MEDIA_BOX
    // ENG-2064 (A47 News) — the template slide's background already carries what keeps its words
    // readable (the style's panel, its fade over a full-bleed photo, or a plain page). A second
    // panel laid over it would hide the photo or add a block the shipped slide never had.
    const backdropInBackground = Boolean(persistedBackground) && storedMetric?.textBackdropPainted === true
    const detectedPanel = backdropInBackground || layout?.backgroundTreatment?.type === 'none'
      ? null
      : layout?.backgroundTreatment?.box
        ? { box: layout.backgroundTreatment.box, fill: layout.backgroundTreatment.color ?? input.theme.background }
        : { box: DEFAULT_PANEL_BOX, fill: input.theme.background }
    // A selected AI slide is flattened and can contain baked date/logo/text near the photo-panel
    // boundary. Extend the opaque editable panel slightly upward so those pixels cannot duplicate
    // the clean editable layers placed above it.
    const artworkMaskStart = detectedPanel
      ? Number(Math.max(
          0,
          Math.min(detectedPanel.box.y, layout?.dateBadge?.box.y ?? detectedPanel.box.y) - 0.04,
        ).toFixed(6))
      : null
    const panel = useFlattenedFallback && detectedPanel && artworkMaskStart != null
      ? {
          ...detectedPanel,
          box: {
            ...detectedPanel.box,
            y: artworkMaskStart,
            height: Number((1 - artworkMaskStart).toFixed(6)),
          },
        }
      : detectedPanel
    const elements: EditableCarouselElement[] = []

    if (persistedBackground) {
      elements.push({
        id: `slide-${slide.position}-background`, name: 'Clean background', type: 'image',
        src: persistedBackground, box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0,
        locked: false, origin: 'detected', warnings: [],
        fit: 'cover', objectPosition: '50% 50%', alt: slide.headline,
      })
    } else if (cleanPhoto) {
      elements.push({
        id: `slide-${slide.position}-photo`, name: 'Content photo', type: 'image', src: cleanPhoto,
        box: mediaBox, zIndex: 0, locked: false, origin: 'operator', warnings: [],
        fit: 'cover', objectPosition: '50% 50%', alt: slide.headline,
      })
    } else if (selectedAiArtwork) {
      elements.push({
        id: `slide-${slide.position}-selected-artwork`, name: 'Flattened AI artwork fallback', type: 'image',
        src: selectedAiArtwork, box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0,
        locked: false, origin: 'operator',
        warnings: ['The clean source photo is unavailable. The flattened AI artwork remains and its baked logo is not duplicated with another overlay.'],
        fit: 'fill', objectPosition: '50% 50%', alt: slide.headline,
      })
    } else {
      reasonCodes.add('slide_asset_missing')
    }

    if (panel) {
      elements.push({
        id: `slide-${slide.position}-panel`, name: 'Text panel', type: 'rectangle',
        box: panel.box, zIndex: 10, locked: false, origin: layout ? 'detected' : 'inferred',
        confidence: layout?.confidence, warnings: layout?.warnings ?? [], fill: panel.fill,
        borderRadiusPx: 0,
      })
    }

    const badge = layout?.dateBadge
    if (slide.dateLabel && badge) {
      const badgeFont = input.theme.accentFont ?? input.theme.bodyFont
      const badgeRequestedSize = badge.typography?.sizePx ?? 24
      const badgeLineHeight = badge.typography?.lineHeight ?? 1
      elements.push({
        id: `slide-${slide.position}-date-shape`, name: 'Date badge shape', type: 'rectangle',
        box: badge.box, zIndex: 20, locked: false, origin: 'detected', confidence: badge.confidence,
        warnings: [], fill: badge.fillColor, borderRadiusPx: badge.cornerRadiusPx,
      })
      elements.push({
        id: `slide-${slide.position}-date-text`, name: 'Date badge text', type: 'text',
        box: badge.box, zIndex: 21, locked: false, origin: 'operator', warnings: [],
        text: slide.dateLabel, spans: [], color: badge.textColor,
        fontFamily: badgeFont, requestedFontSizePx: badgeRequestedSize,
        fontSizePx: fitEditableTextSize({ text: slide.dateLabel, fontFamily: badgeFont,
          fontWeight: badge.typography?.weight ?? 700, requestedSizePx: badgeRequestedSize,
          lineHeight: badgeLineHeight, maxLines: 1, box: badge.box, canvas: input }),
        fontWeight: badge.typography?.weight ?? 700,
        lineHeight: badgeLineHeight,
        align: badge.align, paddingPx: 4, borderRadiusPx: badge.cornerRadiusPx, maxLines: 1,
      })
    }

    // ENG-2133 — a template slide whose headline was set at its painted siblings' size records that size.
    const matchedHeadlinePx = typeof storedMetric?.headlineFontPx === 'number' && storedMetric.headlineFontPx > 0 ? storedMetric.headlineFontPx : undefined
    const headlineRequestedSize = matchedHeadlinePx ?? storedTypography?.detected.sizePx ?? headline.typography?.sizePx ?? 64
    const headlineWeight = storedTypography?.selected.weight ?? headline.typography?.weight ?? input.theme.headingFontWeight ?? 700
    const headlineLineHeight = storedTypography?.detected.lineHeight ?? headline.typography?.lineHeight ?? 1.05
    const headlineMaxLines = Math.min(headline.maxLines, Math.max(1, safeArea.slots.headline.budget.maxLines))
    const headlineSize = fitEditableTextSize({
      text: slide.headline, fontFamily: selectedHeadingFont, fontWeight: headlineWeight,
      requestedSizePx: headlineRequestedSize, lineHeight: headlineLineHeight,
      maxLines: headlineMaxLines, box: headlineBox, canvas: input,
    })
    elements.push({
      id: `slide-${slide.position}-headline`, name: 'Headline', type: 'text',
      box: headlineBox, zIndex: 30, locked: false, origin: 'operator', warnings: [],
      text: slide.headline,
      spans: (headline.colorSemantics?.emphasisColor || (layout?.headlineHighlightMode && layout.headlineHighlightMode !== 'none'))
        ? highlightSpans(
            slide.headline,
            slide.highlightPhrase,
            headline.colorSemantics?.emphasisColor ?? input.theme.accent,
          )
        : [],
      color: headline.colorSemantics?.baseColor ?? headline.typography?.color ?? input.theme.foreground,
      fontFamily: selectedHeadingFont, detectedFontFamily: detectedHeadingFont,
      fontSelection: headingSubstituted ? 'substituted' : 'exact',
      requestedFontSizePx: headlineRequestedSize, fontSizePx: headlineSize,
      fontWeight: headlineWeight, lineHeight: headlineLineHeight,
      align: headline.align, paddingPx: 0, borderRadiusPx: 0, maxLines: headlineMaxLines,
    })

    if (slide.eyebrow) {
      elements.push({
        id: `slide-${slide.position}-eyebrow`, name: 'Eyebrow', type: 'text',
        box: safeArea.slots.eyebrow.presence === 'forbidden'
          ? clampBoxToCarouselSafeArea(
              { x: headlineBox.x, y: Math.max(0, headlineBox.y - 0.05), width: headlineBox.width, height: 0.04 },
              safeArea,
            )
          : safeArea.slots.eyebrow.box,
        zIndex: 29, locked: false, origin: 'inferred', warnings: [], text: slide.eyebrow,
        spans: [], color: input.theme.accent, fontFamily: input.theme.accentFont ?? input.theme.bodyFont,
        fontSizePx: 23, fontWeight: input.theme.accentFontWeight ?? 700, lineHeight: 1,
        align: headline.align, paddingPx: 0, borderRadiusPx: 0, maxLines: 1,
      })
    }

    const bodyMaxLines = Math.min(body.maxLines, Math.max(1, safeArea.slots.body.budget.maxLines))
    // ENG-2208 — a template slide whose body was set at its painted siblings' size records that size.
    const matchedBodyPx = typeof storedMetric?.bodyFontPx === 'number' && storedMetric.bodyFontPx > 0 ? storedMetric.bodyFontPx : undefined
    const bodyRequestedSize = matchedBodyPx ?? body.typography?.sizePx ?? 32
    if (slide.body && body.presence !== 'forbidden') {
      elements.push({
        id: `slide-${slide.position}-body`, name: 'Body', type: 'text', box: bodyBox,
        zIndex: 31, locked: false, origin: 'operator', warnings: [], text: slide.body, spans: [],
        color: body.colorSemantics?.baseColor ?? body.typography?.color ?? input.theme.foreground, fontFamily: input.theme.bodyFont,
        fontSizePx: fitEditableTextSize({
          text: slide.body, fontFamily: input.theme.bodyFont,
          fontWeight: body.typography?.weight ?? input.theme.bodyFontWeight ?? 500,
          requestedSizePx: bodyRequestedSize,
          lineHeight: body.typography?.lineHeight ?? 1.25,
          maxLines: bodyMaxLines, box: bodyBox, canvas: input,
        }),
        requestedFontSizePx: bodyRequestedSize,
        fontWeight: body.typography?.weight ?? input.theme.bodyFontWeight ?? 500,
        lineHeight: body.typography?.lineHeight ?? 1.25, align: body.align, paddingPx: 0,
        borderRadiusPx: 0, maxLines: bodyMaxLines,
      })
    }

    if (slide.attribution) {
      elements.push({
        id: `slide-${slide.position}-attribution`, name: 'Attribution', type: 'text',
        box: clampBoxToCarouselSafeArea(
          { x: bodyBox.x, y: Math.min(0.92, bodyBox.y + bodyBox.height), width: bodyBox.width, height: 0.05 },
          safeArea,
        ),
        zIndex: 32, locked: false, origin: 'inferred', warnings: [], text: slide.attribution,
        spans: [], color: input.theme.muted, fontFamily: input.theme.bodyFont, fontSizePx: 26,
        fontWeight: 600, lineHeight: 1.2, align: body.align, paddingPx: 0, borderRadiusPx: 0, maxLines: 2,
      })
    }

    if (slide.sourceLine) {
      const footer = layout?.sourceFooter
      elements.push({
        id: `slide-${slide.position}-source`, name: 'Source footer', type: 'text',
        box: safeArea.slots.footer.box,
        zIndex: 33, locked: false, origin: footer ? 'detected' : 'inferred',
        confidence: footer?.confidence, warnings: [], text: slide.sourceLine, spans: [],
        color: footer?.typography?.color ?? input.theme.muted, fontFamily: input.theme.bodyFont,
        fontSizePx: footer?.typography?.sizePx ?? 18, fontWeight: footer?.typography?.weight ?? 400,
        lineHeight: footer?.typography?.lineHeight ?? 1.2, align: footer?.align ?? 'left',
        paddingPx: 0, borderRadiusPx: 0, maxLines: 1,
      })
    }

    if (input.theme.brandMarkUrl?.trim() && !useFlattenedFallback) {
      // ENG-803 — the brand's own setting wins, hugging the corner it names, exactly as the
      // compositor stamped it; else the reference's slot; else the corner default.
      const placed = input.theme.logoPlacement ? logoPlacementBox(input.theme.logoPlacement) : null
      // ENG-847 — the renderer may have moved the logo off the text; the layer goes where it was
      // actually stamped, so the download matches the posted slide.
      const stamped = stampedLogoFrom(storedMetric?.logoStamp)
      const logoBox = stamped?.box ?? placed?.box ?? layout?.logoSlot?.box ?? DEFAULT_CAROUSEL_LOGO_BOX
      const objectPosition = stamped
        ? stamped.objectPosition
        : placed
          ? logoObjectPosition(placed)
          : '50% 50%'
      elements.push({
        id: `slide-${slide.position}-logo`, name: 'Workspace primary logo', type: 'image',
        src: input.theme.brandMarkUrl, box: { ...logoBox },
        zIndex: 40, locked: false, origin: placed ? 'inferred' : layout?.logoSlot ? 'detected' : 'inferred',
        confidence: placed ? undefined : layout?.logoSlot?.confidence, warnings: [], fit: 'contain',
        objectPosition, alt: `${input.theme.brandName} logo`,
      })
    }

    return {
      manifestVersion: 1 as const,
      revision: 1,
      canvas: { width: input.width, height: input.height, background: input.theme.background },
      provenance: { fixture: 'production', sourceVariantId: variant.id, sourceMethod: variant.method },
      elements,
    }
  })

  // A missing workspace logo means there is nothing to PLACE, not that reconstruction is unsafe —
  // blocking here made every empty-brand-kit workspace unexportable (found live 2026-08-17 on the
  // first layered export: Daman has no logo, so 'unavailable' fired despite 7/7 clean backgrounds).
  // Both codes stay REPORTED on the document; neither blocks.
  const NON_BLOCKING_REASONS = new Set([
    'clean_source_photo_missing',
    'workspace_logo_missing',
    // A partial post-render reconstruction deliberately keeps the affected slide as flattened
    // artwork while preserving the other editable layers. It must remain downloadable as a
    // partial PPTX instead of being mislabeled as unsafe/unavailable.
    'post_render_reconstruction_partial',
  ])
  const unavailableReasons = [...reasonCodes].some((reason) => (
    !NON_BLOCKING_REASONS.has(reason)
    && reason !== 'text_overlap_repaired'
    && !reason.endsWith('_geometry_repaired')
  ))
  // 'layered' may carry ZERO reason codes (manifest schema refinement) — any surviving
  // non-blocking code (missing photo, missing logo) downgrades to 'partial', which exports.
  const classification = unavailableReasons
    ? 'unavailable' as const
    : reasonCodes.size > 0
      ? 'partial' as const
      : 'layered' as const
  return parseEditableCarouselDocument({
    documentVersion: 1,
    classification,
    reasonCodes: [...reasonCodes],
    warnings: [...warnings],
    slides,
  })
}
