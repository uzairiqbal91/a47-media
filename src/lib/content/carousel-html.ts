import type {
  CarouselRenderInput,
  CarouselRenderSlide,
  CarouselRenderTheme,
} from '@/lib/content/carousel-render-contract'
import type {
  CarouselNormalizedBox,
  CarouselReferenceLayout,
  CarouselSlideArchetype,
  CarouselStyleProfile,
  CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import {
  resolveCarouselReferenceEntry,
  resolveCarouselSlideTextSlots,
} from '@/lib/content/carousel-style-profile'
import { resolveCarouselSafeAreaContract } from '@/lib/content/carousel-safe-areas'

const escapeHtml = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

const cssString = (value: string): string => value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
const percent = (value: number): string =>
  Number((value * 100).toFixed(4)).toString()

function typographyStyle(
  slot: CarouselTextSlotContract,
  theme: CarouselRenderTheme,
  role: 'headline' | 'body',
): string {
  const typography = slot.typography
  if (!typography) return ''
  const textColor = slot.colorSemantics?.baseColor ?? typography.color
  const selectedHeading = 'A47SelectedHeading'
  const family = typography.family === 'condensed_sans'
    ? `${theme.headingFontCategory === 'condensed_sans' ? `${selectedHeading},` : ''}Arial Narrow,Arial Black,${cssString(theme.headingFont)}`
    : typography.family === 'serif'
      ? `${theme.headingFontCategory === 'serif' ? `${selectedHeading},` : ''}Georgia,Times New Roman,serif`
      : typography.family === 'monospace'
        ? 'ui-monospace,SFMono-Regular,Menlo,monospace'
        : role === 'headline' && theme.headingFontCategory === 'sans'
          ? `${selectedHeading},A47SelectedBody,Helvetica Neue,Helvetica,Arial,${cssString(theme.bodyFont)}`
          : `A47SelectedBody,Helvetica Neue,Helvetica,Arial,${cssString(theme.bodyFont)}`
  return [
    `font-family:${family}`,
    `font-size:${typography.sizePx}px`,
    `font-weight:${typography.weight}`,
    `line-height:${typography.lineHeight}`,
    `letter-spacing:${typography.letterSpacingEm}em`,
    ...(textColor ? [`color:${textColor}`] : []),
  ].join(';')
}

function slotAttributes(slot: CarouselTextSlotContract): string {
  const detectedSize = slot.typography?.sizePx
  const minimumSize = detectedSize ? Math.max(12, Math.round(detectedSize * 0.75)) : 12
  return `data-target-lines="${slot.targetLines}" data-min-font-size="${minimumSize}"`
}

function imageLayer(slide: CarouselRenderSlide): string {
  if (!slide.resolvedImageUrl) return '<div class="fallback-art" aria-hidden="true"></div>'
  return `<div class="photo" style="background-image:url(&quot;${escapeHtml(slide.resolvedImageUrl)}&quot;)" aria-hidden="true"></div>`
}

function treatmentStyle(
  treatment: NonNullable<CarouselReferenceLayout['backgroundTreatment']>,
  fallbackColor: string,
): string {
  const box = treatment.box
  const position = box
    ? `left:${percent(box.x)}%;right:auto;top:${percent(box.y)}%;bottom:auto;width:${percent(box.width)}%;height:${percent(box.height)}%`
    : 'inset:0'
  const color = treatment.color ?? fallbackColor
  const opacity = treatment.opacity ?? 1
  if (treatment.type === 'none') return 'display:none'
  if (treatment.type === 'solid_panel' || treatment.type === 'uniform_overlay') {
    return `${position};background:${color};opacity:${opacity}`
  }
  if (treatment.type === 'linear_fade') {
    const angle = treatment.direction === 'bottom_to_top' ? '0deg' : '180deg'
    return `${position};background:linear-gradient(${angle},transparent ${treatment.startPercent ?? 0}%,color-mix(in srgb,${color} ${Math.round(opacity * 100)}%,transparent) ${treatment.endPercent ?? 100}%)`
  }
  return `${position};background:radial-gradient(circle at center,color-mix(in srgb,${color} ${Math.round(opacity * 100)}%,transparent),transparent 70%)`
}

function referenceDecorations(
  slide: CarouselRenderSlide,
  theme: CarouselRenderTheme,
  layout: CarouselReferenceLayout | undefined,
): string {
  if (!layout) return ''
  const overlays = (layout.overlayTreatments ?? []).map((treatment, index) =>
    `<div class="reference-overlay reference-overlay-${index}" style="${treatmentStyle(treatment, theme.background)}" aria-hidden="true"></div>`,
  ).join('')
  const badge = layout.dateBadge
  if (!badge || !slide.dateLabel) return overlays
  const typography = badge.typography
  const family = typography?.family === 'serif'
    ? 'A47SelectedHeading,Georgia,Times New Roman,serif'
    : typography?.family === 'monospace'
      ? 'ui-monospace,SFMono-Regular,Menlo,monospace'
      : typography?.family === 'condensed_sans'
        ? 'A47SelectedHeading,Arial Narrow,Arial Black,sans-serif'
        : 'A47SelectedAccent,A47SelectedBody,Helvetica Neue,Arial,sans-serif'
  const box = badge.box
  return `${overlays}<div class="reference-date-badge" style="left:${percent(box.x)}%;top:${percent(box.y)}%;width:${percent(box.width)}%;height:${percent(box.height)}%;background:${badge.fillColor};color:${badge.textColor};opacity:${badge.opacity};border-radius:${badge.cornerRadiusPx}px;text-align:${badge.align};font-family:${family};font-size:${typography?.sizePx ?? 24}px;font-weight:${typography?.weight ?? 700};line-height:${typography?.lineHeight ?? 1};letter-spacing:${typography?.letterSpacingEm ?? 0}em">${escapeHtml(slide.dateLabel)}</div>`
}

function sourceFooter(
  slide: CarouselRenderSlide,
  theme: CarouselRenderTheme,
  profile: CarouselStyleProfile,
  /** Resolved footer geometry — already clamped inside the safe area (ENG-416). */
  footerBox: CarouselNormalizedBox,
  referenceLayout?: CarouselReferenceLayout,
): string {
  const footer = referenceLayout?.sourceFooter
  const typography = footer?.typography
  const family = typography?.family === 'serif'
    ? 'A47SelectedHeading,Georgia,Times New Roman,serif'
    : typography?.family === 'monospace'
      ? 'ui-monospace,SFMono-Regular,Menlo,monospace'
      : typography?.family === 'condensed_sans'
        ? 'A47SelectedHeading,Arial Narrow,Arial Black,sans-serif'
        : 'A47SelectedBody,Helvetica Neue,Arial,sans-serif'
  const source = footer?.present && slide.sourceLine
    ? `<div class="reference-source-footer" style="left:${percent(footerBox.x)}%;top:${percent(footerBox.y)}%;width:${percent(footerBox.width)}%;height:${percent(footerBox.height)}%;text-align:${footer.align};font-family:${family};font-size:${typography?.sizePx ?? 18}px;font-weight:${typography?.weight ?? 400};line-height:${typography?.lineHeight ?? 1.2};letter-spacing:${typography?.letterSpacingEm ?? 0}em;${typography?.color ? `color:${typography.color};` : ''}">${escapeHtml(slide.sourceLine)}</div>`
    : ''
  const footerBrand = profile.frame.showBrand && !profile.frame.signatureDivider.enabled
    ? `<strong>${escapeHtml(theme.brandName)}</strong>`
    : ''
  return `${source}<footer class="frame-footer"><span></span>${footerBrand}</footer>`
}

function signatureDivider(theme: CarouselRenderTheme, profile: CarouselStyleProfile): string {
  if (!profile.frame.showBrand || !profile.frame.signatureDivider.enabled) return ''
  const mark = theme.brandMarkUrl
    ? `<img src="${escapeHtml(theme.brandMarkUrl)}" alt="">`
    : `<span aria-hidden="true">${escapeHtml(theme.brandName.trim().slice(0, 1).toUpperCase() || '•')}</span>`
  return `<div class="signature-divider" aria-label="${escapeHtml(theme.brandName)}"><i></i>${mark}<i></i></div>`
}

function highlightedHeadline(
  slide: CarouselRenderSlide,
  profile: CarouselStyleProfile,
  slot?: CarouselTextSlotContract,
): string {
  if (profile.heading.highlightMode === 'none') return escapeHtml(slide.headline)
  const emphasisColor = slot?.colorSemantics?.emphasisColor
  const emphasisStyle = emphasisColor ? ` style="color:${emphasisColor}"` : ''
  if (slide.highlightPhrase) {
    const index = slide.headline.toLocaleLowerCase().lastIndexOf(slide.highlightPhrase.toLocaleLowerCase())
    if (index >= 0) {
      const before = slide.headline.slice(0, index)
      const highlighted = slide.headline.slice(index, index + slide.highlightPhrase.length)
      const after = slide.headline.slice(index + slide.highlightPhrase.length)
      const lineClass = before.trim() && !after.trim() ? ' headline-highlight-line' : ''
      return `${escapeHtml(before)}<span class="headline-highlight${lineClass}"${emphasisStyle}>${escapeHtml(highlighted)}</span>${escapeHtml(after)}`
    }
  }
  if (slot?.colorSemantics?.emphasisColor) return escapeHtml(slide.headline)
  const words = slide.headline.split(/\s+/).filter(Boolean)
  if (words.length < 3) {
    return escapeHtml(slide.headline)
  }
  const highlightCount = Math.min(4, Math.max(2, Math.ceil(words.length * 0.38)))
  const splitAt = words.length - highlightCount
  return `${escapeHtml(words.slice(0, splitAt).join(' '))} <span class="headline-highlight"${emphasisStyle}>${escapeHtml(words.slice(splitAt).join(' '))}</span>`
}

function cover(
  slide: CarouselRenderSlide,
  theme: CarouselRenderTheme,
  profile: CarouselStyleProfile,
  archetype: CarouselSlideArchetype,
  referenceLayout: CarouselReferenceLayout | undefined,
  footerBox: CarouselNormalizedBox,
): string {
  const decorations = referenceDecorations(slide, theme, referenceLayout)
  if (referenceLayout) {
    const headline = archetype.slots.headline.presence !== 'forbidden' && slide.headline
      ? `<div class="slot slot-headline" data-slot="headline" ${slotAttributes(archetype.slots.headline)}><h1 style="${typographyStyle(archetype.slots.headline, theme, 'headline')}">${highlightedHeadline(slide, profile, archetype.slots.headline)}</h1></div>`
      : ''
    const body = archetype.slots.body.presence !== 'forbidden' && slide.body
      ? `<div class="slot slot-body" data-slot="body" ${slotAttributes(archetype.slots.body)}><p class="cover-body" style="${typographyStyle(archetype.slots.body, theme, 'body')}">${escapeHtml(slide.body)}</p></div>`
      : ''
    return `<div class="cover-image-region">${imageLayer(slide)}</div>
      ${decorations}
      <div class="cover-shade"></div>
      <main class="cover-main cover-slot-main fit slot-layout" data-text-align="${archetype.textAlign}" data-copy-anchor="${archetype.textAlign}" data-box-layout="true">
        ${headline}
        ${body}
      </main>
      ${sourceFooter(slide, theme, profile, footerBox, referenceLayout)}`
  }
  return `<div class="cover-image-region">${imageLayer(slide)}</div>
    ${decorations}
    <div class="cover-shade"></div>
    <main class="cover-main fit" data-text-align="${profile.cover.textAlign}" data-copy-anchor="${profile.cover.copyBlockAnchor}">
      ${profile.cover.showEyebrow && slide.eyebrow ? `<p class="eyebrow">${escapeHtml(slide.eyebrow)}</p>` : ''}
      <h1>${highlightedHeadline(slide, profile, archetype.slots.headline)}</h1>
      ${slide.body ? `<p class="cover-body">${escapeHtml(slide.body)}</p>` : ''}
    </main>
    ${signatureDivider(theme, profile)}
    ${profile.frame.bottomCta.enabled
      ? '<div class="bottom-cta">SWIPE FOR MORE</div>'
      : ''}
    ${sourceFooter(slide, theme, profile, footerBox, referenceLayout)}`
}

function editorial(
  slide: CarouselRenderSlide,
  theme: CarouselRenderTheme,
  profile: CarouselStyleProfile,
  archetype: CarouselSlideArchetype,
  referenceLayout: CarouselReferenceLayout | undefined,
  footerBox: CarouselNormalizedBox,
): string {
  const receiptClass = slide.kind === 'receipt' ? ' receipt' : ''
  const headline = archetype.slots.headline.presence !== 'forbidden' && slide.headline
    ? `<div class="slot slot-headline" data-slot="headline" ${slotAttributes(archetype.slots.headline)}><h1 style="${typographyStyle(archetype.slots.headline, theme, 'headline')}">${escapeHtml(slide.headline)}</h1></div>`
    : ''
  const body = archetype.slots.body.presence !== 'forbidden' && slide.body
    ? `<div class="slot slot-body" data-slot="body" ${slotAttributes(archetype.slots.body)}><div class="body-card"><p style="${typographyStyle(archetype.slots.body, theme, 'body')}">${escapeHtml(slide.body)}</p></div></div>`
    : ''
  return `<div class="middle-backdrop" aria-hidden="true"></div>
    <div class="grid" aria-hidden="true"></div>
    <main class="editorial-main fit slot-layout${receiptClass}" data-text-align="${archetype.textAlign}" data-box-layout="true">
      ${slide.eyebrow ? `<p class="eyebrow">${escapeHtml(slide.eyebrow)}</p>` : ''}
      ${headline}
      ${body}
      ${slide.attribution ? `<p class="attribution">${escapeHtml(slide.attribution)}</p>` : ''}
    </main>
    ${sourceFooter(slide, theme, profile, footerBox, referenceLayout)}`
}

function imageExplainer(
  slide: CarouselRenderSlide,
  theme: CarouselRenderTheme,
  profile: CarouselStyleProfile,
  archetype: CarouselSlideArchetype,
  referenceLayout: CarouselReferenceLayout | undefined,
  footerBox: CarouselNormalizedBox,
): string {
  const headline = archetype.slots.headline.presence !== 'forbidden' && slide.headline
    ? `<div class="slot slot-headline" data-slot="headline" ${slotAttributes(archetype.slots.headline)}><h1 style="${typographyStyle(archetype.slots.headline, theme, 'headline')}">${highlightedHeadline(slide, profile, archetype.slots.headline)}</h1></div>`
    : ''
  const body = archetype.slots.body.presence !== 'forbidden' && slide.body
    ? `<div class="slot slot-body" data-slot="body" ${slotAttributes(archetype.slots.body)}><p class="middle-body" style="${typographyStyle(archetype.slots.body, theme, 'body')}">${escapeHtml(slide.body)}</p></div>`
    : ''
  return `<div class="middle-backdrop" aria-hidden="true"></div>
    <div class="middle-image-region">${imageLayer(slide)}</div>
    ${referenceDecorations(slide, theme, referenceLayout)}
    <main class="middle-main fit slot-layout" data-text-align="${archetype.textAlign}" data-box-layout="true">
      ${profile.middle.showEyebrow && slide.eyebrow ? `<p class="eyebrow">${escapeHtml(slide.eyebrow)}</p>` : ''}
      ${headline}
      ${body}
      ${slide.attribution ? `<p class="attribution">${escapeHtml(slide.attribution)}</p>` : ''}
    </main>
    ${sourceFooter(slide, theme, profile, footerBox, referenceLayout)}`
}

export function buildCarouselSlideHtml(input: CarouselRenderInput, slide: CarouselRenderSlide): string {
  const { theme: baseTheme, width, height } = input
  const baseStyleProfile = input.styleProfile
  const resolvedSlots = resolveCarouselSlideTextSlots(baseStyleProfile, slide)
  // ENG-416: the preview paints the SAME resolved geometry the layered renderer and the exports
  // use — clamped inside the safe area — so what an operator reviews is what ships.
  const safeAreaContract = resolveCarouselSafeAreaContract({
    profile: baseStyleProfile,
    slide,
    canvas: { width, height },
    hasBrandMark: Boolean(baseTheme.brandMarkUrl?.trim()),
    logoPlacement: baseTheme.logoPlacement,
    copySample: `${slide.headline} ${slide.body ?? ''}`,
  })
  const footerBox = safeAreaContract.slots.footer.box
  const baseArchetype = resolvedSlots.archetype
  const referenceLayout = resolveCarouselReferenceEntry(baseStyleProfile, slide)?.layout
  const archetype: CarouselSlideArchetype = referenceLayout
    ? {
        ...baseArchetype,
        slots: {
          headline: resolvedSlots.headline,
          body: resolvedSlots.body,
        },
      }
    : baseArchetype
  const mediaBox: CarouselNormalizedBox | undefined = referenceLayout?.mediaBox
  const backgroundTreatment = referenceLayout?.backgroundTreatment
  const usesCoverLayout = slide.kind === 'cover'
  const styleProfile = usesCoverLayout
    ? {
        ...baseStyleProfile,
        cover: {
          ...baseStyleProfile.cover,
          imageMode:
            archetype.mediaMode === 'full_bleed'
              ? 'full_bleed' as const
              : archetype.mediaMode === 'top_panel'
                ? 'top_panel' as const
                : baseStyleProfile.cover.imageMode,
          imageHeightPercent:
            archetype.mediaMode === 'full_bleed' || archetype.mediaMode === 'top_panel'
              ? archetype.imageHeightPercent
              : baseStyleProfile.cover.imageHeightPercent,
          textAlign: archetype.textAlign,
          copyBlockAnchor: archetype.textAlign,
        },
        heading: {
          ...baseStyleProfile.heading,
          family:
            archetype.headingFamily === 'serif'
              ? 'serif' as const
              : archetype.headingFamily === 'heavy_sans'
                ? 'heavy_sans' as const
                : 'condensed_sans' as const,
          uppercase: archetype.headingUppercase,
          sizePx: archetype.headingSizePx,
          lineHeight: Math.min(1.2, archetype.headingLineHeight),
        },
      }
    : baseStyleProfile
  const theme = { ...baseTheme, ...(archetype.colors ?? {}) }
  // Component analysis is position-specific and therefore outranks the reusable archetype. A
  // detected media box must render even if the coarse archetype classified this position as text.
  const usesMiddleImageLayout = !usesCoverLayout && Boolean(mediaBox || archetype.mediaMode !== 'none')
  const body = usesCoverLayout
    ? cover(slide, theme, styleProfile, archetype, referenceLayout, footerBox)
    : usesMiddleImageLayout
      ? imageExplainer(slide, theme, styleProfile, archetype, referenceLayout, footerBox)
      : editorial(slide, theme, styleProfile, archetype, referenceLayout, footerBox)
  const pageLabel = `${slide.position.toString().padStart(2, '0')} / ${input.slides.length.toString().padStart(2, '0')}`
  const headingFamily =
    styleProfile.heading.family === 'serif'
      ? 'A47SelectedHeading, Georgia, Times New Roman, serif'
      : 'A47SelectedHeading, Arial Narrow, Arial Black, sans-serif'
  const imagePosition =
    styleProfile.cover.imagePosition === 'top'
      ? 'center top'
      : styleProfile.cover.imagePosition === 'faces'
        ? 'center 28%'
        : 'center'
  const isPanel = styleProfile.cover.imageMode === 'top_panel'
  const panelTop = styleProfile.cover.imageHeightPercent
  const signature = styleProfile.frame.signatureDivider
  const dividerAlpha = signature.lineOpacity.toFixed(2)
  const leftDividerBackground = signature.fadeMode === 'outer_edges'
    ? `linear-gradient(90deg,transparent 0%,rgba(255,255,255,${dividerAlpha}) ${signature.fadePercent}%)`
    : `rgba(255,255,255,${dividerAlpha})`
  const rightDividerBackground = signature.fadeMode === 'outer_edges'
    ? `linear-gradient(90deg,rgba(255,255,255,${dividerAlpha}) ${100 - signature.fadePercent}%,transparent 100%)`
    : `rgba(255,255,255,${dividerAlpha})`
  // A boundary signature is visual decoration, not the first copy row. Keep the headline below the
  // complete mark + breathing room even when the pixel extractor sees the divider before the text.
  const signatureClearance = signature.enabled && signature.position === 'boundary'
    ? signature.markSizePx / 2 + 18
    : 0
  const effectiveCopyOffset = Math.max(styleProfile.cover.copyTopOffsetPx, signatureClearance)
  const coverCopyTop = `calc(${panelTop}% + ${effectiveCopyOffset}px)`
  const headingWidthPercent = 100 / styleProfile.heading.horizontalScale
  const panelStartPx = Math.round((panelTop / 100) * height)
  const coverBottomReserve = 56
  const middleHeadingFamily =
    archetype.headingFamily === 'serif'
          ? 'A47SelectedHeading, Georgia, Times New Roman, serif'
          : 'A47SelectedHeading, Arial Narrow, Arial Black, sans-serif'
  const gradientAlpha = Math.round(archetype.gradientOpacity * 255)
    .toString(16)
    .padStart(2, '0')
  const headlineBox = safeAreaContract.slots.headline.box
  const bodyBox = safeAreaContract.slots.body.box
  const verticalAlignment = (value: 'top' | 'center' | 'bottom'): string =>
    value === 'center' ? 'center' : value === 'bottom' ? 'flex-end' : 'flex-start'
  const detectedTreatmentCss = backgroundTreatment
    ? treatmentStyle(backgroundTreatment, theme.background)
    : null

  return `<!doctype html>
<html lang="en" data-fit="1">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${width},initial-scale=1">
<style>
  ${theme.headingFontDataUrl ? `@font-face{font-family:"A47SelectedHeading";src:url("${theme.headingFontDataUrl}");font-style:normal;font-weight:${theme.headingFontVariable ? '100 900' : theme.headingFontWeight ?? 800};font-display:block}` : ''}
  ${theme.bodyFontDataUrl ? `@font-face{font-family:"A47SelectedBody";src:url("${theme.bodyFontDataUrl}");font-style:normal;font-weight:${theme.bodyFontVariable ? '100 900' : theme.bodyFontWeight ?? 500};font-display:block}` : ''}
  ${theme.bodyBoldFontDataUrl ? `@font-face{font-family:"A47SelectedBody";src:url("${theme.bodyBoldFontDataUrl}");font-style:normal;font-weight:${theme.bodyBoldFontVariable ? '100 900' : theme.bodyBoldFontWeight ?? 700};font-display:block}` : ''}
  ${theme.accentFontDataUrl ? `@font-face{font-family:"A47SelectedAccent";src:url("${theme.accentFontDataUrl}");font-style:normal;font-weight:${theme.accentFontVariable ? '100 900' : theme.accentFontWeight ?? 700};font-display:block}` : ''}
  *{box-sizing:border-box;font-synthesis:none}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}
  body{position:relative;background:${theme.background};color:${theme.foreground};font-family:${cssString(theme.bodyFont)};padding:${styleProfile.frame.insetPx}px}
  .photo,.fallback-art,.cover-shade,.grid{position:absolute;inset:0}
  .reference-overlay{position:absolute;z-index:1;pointer-events:none}
  .reference-date-badge{position:absolute;z-index:4;display:flex;align-items:center;justify-content:center;padding:0 .45em;white-space:nowrap;overflow:hidden;pointer-events:none}
  .cover-image-region{position:absolute;${usesCoverLayout && mediaBox
    ? `left:${percent(mediaBox.x)}%;right:auto;top:${percent(mediaBox.y)}%;width:${percent(mediaBox.width)}%;height:${percent(mediaBox.height)}%`
    : `left:0;right:0;top:0;height:${isPanel ? panelTop : 100}%`};overflow:hidden}
  .middle-backdrop{position:absolute;inset:0;${archetype.backgroundTreatment === 'soft_gradient'
    ? `background:radial-gradient(circle at ${archetype.gradientAnchorXPercent}% ${archetype.gradientAnchorYPercent}%,${theme.accent}${gradientAlpha} 0,transparent ${archetype.gradientRadiusPercent}%),${theme.background}`
    : `background:${theme.background}`}}
  .middle-image-region{position:absolute;${mediaBox
    ? `left:${percent(mediaBox.x)}%;right:auto;top:${percent(mediaBox.y)}%;width:${percent(mediaBox.width)}%;height:${percent(mediaBox.height)}%`
    : `left:${archetype.imageInsetPx}px;right:${archetype.imageInsetPx}px;top:${archetype.imageInsetPx}px;height:calc(${archetype.imageHeightPercent}% - ${archetype.imageInsetPx}px)`};overflow:hidden;border-radius:${archetype.imageRadiusPx}px}
  .middle-image-region .photo{background-position:center;background-size:${archetype.role === 'screenshot_card' ? 'contain' : 'cover'};background-repeat:no-repeat}
  .photo{background-size:cover;background-position:${imagePosition}}
  .fallback-art{background:
    radial-gradient(circle at 20% 20%,${theme.accent}66 0,transparent 32%),
    radial-gradient(circle at 80% 70%,${theme.surface} 0,transparent 45%),
    linear-gradient(145deg,${theme.background},${theme.surface})}
  .cover-shade{z-index:2;${detectedTreatmentCss ?? (isPanel
    ? `top:${Math.max(0, panelTop - styleProfile.cover.fadeHeightPercent)}%;background:linear-gradient(180deg,transparent 0%,color-mix(in srgb,${theme.background} ${Math.round(styleProfile.cover.fadeOpacity * 100)}%,transparent) 42%,${theme.background} 100%)`
    : 'background:linear-gradient(180deg,rgba(0,0,0,.22),rgba(0,0,0,.16) 42%,rgba(0,0,0,.9))')}}
  .grid{opacity:.42;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:90px 90px}
  main{position:absolute;z-index:3;left:76px;right:76px;transform-origin:top left}
  .cover-main{top:${isPanel ? coverCopyTop : '112px'};left:${styleProfile.frame.panelPaddingPx}px;right:${styleProfile.frame.panelPaddingPx}px;max-width:${width - styleProfile.frame.panelPaddingPx * 2}px;${isPanel ? '' : 'text-shadow:0 3px 24px rgba(0,0,0,.72)'}}
  .cover-slot-main{inset:0;max-width:none;text-shadow:none}
  .cover-main[data-text-align="center"]{text-align:center}
  .slot-layout{inset:0;transform:none}
  .slot{position:absolute;display:flex;overflow:hidden}
  .slot>*{width:100%}
  .slot-headline{left:${percent(headlineBox.x)}%;top:${percent(headlineBox.y)}%;width:${percent(headlineBox.width)}%;height:${percent(headlineBox.height)}%;align-items:${verticalAlignment(archetype.slots.headline.verticalAlign)};text-align:${archetype.slots.headline.align}}
  .slot-body{left:${percent(bodyBox.x)}%;top:${percent(bodyBox.y)}%;width:${percent(bodyBox.width)}%;height:${percent(bodyBox.height)}%;align-items:${verticalAlignment(archetype.slots.body.verticalAlign)};text-align:${archetype.slots.body.align}}
  .editorial-main{top:0;left:0;right:0;bottom:0;text-align:${archetype.textAlign}}
  .editorial-main h1{font-family:${middleHeadingFamily};font-size:${archetype.headingSizePx}px;font-weight:${archetype.headingWeight};line-height:${archetype.headingLineHeight};${archetype.headingUppercase ? 'text-transform:uppercase' : 'text-transform:none'}}
  .middle-main{top:0;left:0;right:0;bottom:0;text-align:${archetype.textAlign}}
  .middle-main h1{font-family:${middleHeadingFamily};font-size:${archetype.headingSizePx}px;font-weight:${archetype.headingWeight};line-height:${archetype.headingLineHeight};letter-spacing:-.035em;${archetype.headingUppercase ? 'text-transform:uppercase' : 'text-transform:none'}}
  .middle-main .headline-highlight{color:${theme.accent}}
  .middle-body{max-width:none;margin:0;font-family:A47SelectedBody, Montserrat, ${cssString(theme.bodyFont)};font-size:31px;line-height:1.44;font-weight:${archetype.bodyWeight};text-wrap:pretty}
  .eyebrow{margin:0 0 28px;color:${theme.accent};font-family:A47SelectedAccent,A47SelectedBody,${cssString(theme.accentFont ?? theme.bodyFont)};font-weight:${theme.accentFontWeight ?? 700};font-size:23px;letter-spacing:.2em;text-transform:uppercase}
  h1{margin:0;font-family:${cssString(theme.headingFont)};font-size:72px;line-height:1.02;letter-spacing:-.035em}
  .cover-main h1{font-family:${cssString(headingFamily)};font-size:${styleProfile.heading.sizePx}px;font-weight:800;line-height:${styleProfile.heading.lineHeight};letter-spacing:-.055em;text-wrap:wrap;${styleProfile.heading.uppercase ? 'text-transform:uppercase;' : ''}max-width:${headingWidthPercent}%;width:${headingWidthPercent}%;transform:scaleX(${styleProfile.heading.horizontalScale});transform-origin:${styleProfile.cover.textAlign === 'center' ? 'center' : 'left'} top}
  .cover-slot-main h1{max-width:none;width:100%;transform:none;transform-origin:top left}
  .cover-slot-main .cover-body{width:100%;max-width:none;margin:0}
  .headline-highlight{color:${theme.accent};font-family:inherit;font-weight:inherit;font-style:inherit;${styleProfile.heading.highlightMode === 'accent_block' ? `background:${theme.accent};color:${theme.background};padding:0 .08em;` : ''}}
  .headline-highlight-line{display:inline;margin:0}
  .cover-main[data-text-align="center"] .headline-highlight-line{display:table;width:max-content;max-width:100%;margin-inline:auto}
  .cover-body{max-width:900px;margin:16px ${styleProfile.supportingText.align === 'center' ? 'auto' : '0'} 0;font-size:${styleProfile.supportingText.sizePx}px;line-height:1.12;font-weight:750;text-wrap:balance;${styleProfile.supportingText.uppercase ? 'text-transform:uppercase;' : ''}text-align:${styleProfile.supportingText.align}}
  .signature-divider{position:absolute;z-index:3;left:${styleProfile.frame.panelPaddingPx}px;right:${styleProfile.frame.panelPaddingPx}px;top:${signature.position === 'boundary' ? `calc(${panelTop}% - ${signature.markSizePx / 2}px)` : 'auto'};bottom:${signature.position === 'footer' ? '62px' : 'auto'};height:${signature.markSizePx}px;display:flex;align-items:center;justify-content:center;gap:${signature.gapPx}px}
  .signature-divider i{display:block;width:${signature.lineWidthPercent}%;height:${signature.lineThicknessPx}px}
  .signature-divider i:first-child{background:${leftDividerBackground}}
  .signature-divider i:last-child{background:${rightDividerBackground}}
  .signature-divider img,.signature-divider span{width:${signature.markSizePx}px;height:${signature.markSizePx}px;flex:none;object-fit:contain}
  .signature-divider img{filter:grayscale(1) brightness(4)}
  .signature-divider span{display:grid;place-items:center;border:2px solid ${theme.foreground};border-radius:50%;color:${theme.foreground};font-family:${cssString(theme.headingFont)};font-size:${Math.round(signature.markSizePx * 0.46)}px;font-weight:800}
  .bottom-cta{position:absolute;left:${styleProfile.frame.panelPaddingPx}px;right:${styleProfile.frame.panelPaddingPx}px;bottom:${styleProfile.frame.bottomCta.bottomOffsetPx}px;text-align:${styleProfile.frame.bottomCta.align};font-family:A47SelectedAccent,A47SelectedBody,${cssString(theme.accentFont ?? theme.bodyFont)};font-size:${styleProfile.frame.bottomCta.sizePx}px;font-weight:${theme.accentFontWeight ?? 700};letter-spacing:.01em;${styleProfile.frame.bottomCta.uppercase ? 'text-transform:uppercase' : ''}}
  .body-card{margin:0;padding:42px 44px;border:1px solid rgba(255,255,255,.12);border-radius:24px;background:${theme.surface}e8}
  .body-card p{margin:0;color:${theme.foreground};font-size:34px;line-height:1.42;font-weight:${archetype.bodyWeight}}
  .receipt h1{font-family:Georgia,serif;font-size:66px;line-height:1.14;font-style:italic}
  .attribution{margin:36px 0 0;color:${theme.muted};font-size:26px;line-height:1.35;font-weight:650}
  .frame-footer{position:absolute;z-index:5;left:${styleProfile.frame.panelPaddingPx}px;right:${styleProfile.frame.panelPaddingPx}px;bottom:28px;display:flex;justify-content:space-between;align-items:flex-end;gap:40px;color:${theme.muted};font-size:20px;line-height:1.25}
  .frame-footer strong{flex:none;color:${theme.foreground};font-family:${cssString(theme.headingFont)};font-size:25px;letter-spacing:.08em;text-transform:uppercase}
  .frame-footer:before{content:"${styleProfile.frame.showProgress ? pageLabel : ''}";position:absolute;bottom:38px;right:0;color:${theme.accent};font-family:A47SelectedAccent,A47SelectedBody,${cssString(theme.accentFont ?? theme.bodyFont)};font-weight:${theme.accentFontWeight ?? 700};letter-spacing:.12em}
  .reference-source-footer{position:absolute;z-index:5;display:flex;align-items:flex-start;overflow:hidden;color:${theme.muted}}
</style>
</head>
<body data-slide-kind="${usesCoverLayout ? 'cover' : usesMiddleImageLayout ? 'middle-image' : slide.kind}" data-content-kind="${slide.kind}" data-style-archetype="${escapeHtml(archetype.id)}" data-style-archetype-role="${archetype.role}" data-layout-source="${referenceLayout?.source ?? 'archetype'}">
${body}
<script>
(() => {
  const limit = ${usesCoverLayout || usesMiddleImageLayout ? height - 86 : height - 150};
  const fit = document.querySelector('.fit');
  const fitCoverHeadline = () => {
    if (document.body.dataset.slideKind !== 'cover') return;
    const headline = fit && fit.querySelector('h1');
    const supporting = fit && fit.querySelector('.cover-body');
    if (!headline) return;
    const baseSize = ${styleProfile.heading.sizePx};
    const baseSupportingSize = ${styleProfile.supportingText.sizePx};
    const minimumSupportingSize = 20;
    const maxSize = Math.min(148, Math.max(baseSize, Math.round(baseSize * 1.4)));
    const maxLines = ${styleProfile.heading.maxLines};
    const maxContentHeight = ${height - panelStartPx - coverBottomReserve - signatureClearance};
    let best = baseSize;
    let bestSupporting = baseSupportingSize;
    const countLines = () => {
      const range = document.createRange();
      range.selectNodeContents(headline);
      const tops = [];
      for (const rect of Array.from(range.getClientRects())) {
        const top = Math.round(rect.top);
        if (!tops.some((value) => Math.abs(value - top) <= 2)) tops.push(top);
      }
      return Math.max(1, tops.length);
    };
    const centerHeadlineInk = () => {
      if (fit.dataset.copyAnchor !== 'center') {
        headline.style.left = '0px';
        return;
      }
      headline.style.left = '0px';
      const range = document.createRange();
      range.selectNodeContents(headline);
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0);
      if (rects.length === 0) return;
      const inkLeft = Math.min(...rects.map((rect) => rect.left));
      const inkRight = Math.max(...rects.map((rect) => rect.right));
      const container = fit.getBoundingClientRect();
      const delta = ((container.left + container.right) / 2) - ((inkLeft + inkRight) / 2);
      headline.style.position = 'relative';
      headline.style.left = delta.toFixed(2) + 'px';
      document.documentElement.dataset.headlineAnchorOffset = delta.toFixed(2);
    };
    for (let size = baseSize; size <= maxSize; size += 2) {
      headline.style.fontSize = size + 'px';
      if (supporting) supporting.style.fontSize = baseSupportingSize + 'px';
      let supportingSize = baseSupportingSize;
      while (supporting && fit.scrollHeight > maxContentHeight && supportingSize > minimumSupportingSize) {
        supportingSize -= 2;
        supporting.style.fontSize = supportingSize + 'px';
      }
      if (countLines() > maxLines || fit.scrollHeight > maxContentHeight) break;
      best = size;
      bestSupporting = supportingSize;
    }
    headline.style.fontSize = best + 'px';
    if (supporting) supporting.style.fontSize = bestSupporting + 'px';
    centerHeadlineInk();
    document.documentElement.dataset.headlineSize = String(best);
    document.documentElement.dataset.supportingSize = String(bestSupporting);
  };
  const applyFit = () => {
    if (!fit) return;
    if (fit.dataset.boxLayout === 'true') {
      const metrics = {};
      for (const slot of Array.from(fit.querySelectorAll('[data-slot]'))) {
        const text = slot.querySelector('h1,p');
        const targetLines = Number(slot.dataset.targetLines || 0);
        const minimumSize = Number(slot.dataset.minFontSize || 12);
        const initialStyle = text ? getComputedStyle(text) : null;
        const initialFontSize = initialStyle ? Number.parseFloat(initialStyle.fontSize) : 0;
        const countTextLines = () => {
          if (!text) return 0;
          const range = document.createRange();
          range.selectNodeContents(text);
          const tops = [];
          for (const lineRect of Array.from(range.getClientRects())) {
            const top = Math.round(lineRect.top);
            if (!tops.some((value) => Math.abs(value - top) <= 2)) tops.push(top);
          }
          return tops.length;
        };
        if (text && targetLines > 0) {
          let size = Number.parseFloat(getComputedStyle(text).fontSize);
          while ((slot.scrollHeight > slot.clientHeight || countTextLines() > targetLines) && size > minimumSize) {
            size -= 1;
            text.style.fontSize = size + 'px';
          }
          document.documentElement.dataset[slot.dataset.slot + 'FontSize'] = size.toFixed(2);
        }
        const rect = slot.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(slot);
        const lineTops = [];
        for (const lineRect of Array.from(range.getClientRects())) {
          const top = Math.round(lineRect.top);
          if (!lineTops.some((value) => Math.abs(value - top) <= 2)) lineTops.push(top);
        }
        metrics[slot.dataset.slot] = {
          x: rect.x / ${width},
          y: rect.y / ${height},
          width: rect.width / ${width},
          height: rect.height / ${height},
          lines: lineTops.length,
          overflow: slot.scrollHeight > slot.clientHeight || slot.scrollWidth > slot.clientWidth || (targetLines > 0 && countTextLines() > targetLines),
          initialFontSizePx: initialFontSize,
          finalFontSizePx: text ? Number.parseFloat(getComputedStyle(text).fontSize) : 0,
          minimumFontSizePx: minimumSize,
          computedFontFamily: text ? getComputedStyle(text).fontFamily : '',
        };
      }
      document.documentElement.dataset.slotMetrics = JSON.stringify(metrics);
      document.documentElement.dataset.fit = '1';
      document.documentElement.dataset.renderReady = 'true';
      return;
    }
    fitCoverHeadline();
    if (document.body.dataset.slideKind === 'cover' && ${isPanel}) {
      const requiredBeforeFit = fit.scrollHeight;
      const minimumTop = ${panelStartPx + signatureClearance};
      const centeredTop = ${panelStartPx} + Math.max(0, (${height - panelStartPx - coverBottomReserve} - requiredBeforeFit) / 2);
      fit.style.top = Math.max(minimumTop, centeredTop) + 'px';
    }
    const top = fit.getBoundingClientRect().top;
    const available = limit - top;
    const required = fit.scrollHeight;
    const scale = required > available ? Math.max(.68, available / required) : 1;
    fit.style.transform = 'scale(' + scale.toFixed(4) + ')';
    document.documentElement.dataset.fit = scale.toFixed(4);
    document.documentElement.dataset.renderReady = 'true';
  };
  const images = Array.from(document.images);
  const imageReady = Promise.all(images.map((img) => img.complete ? Promise.resolve() : new Promise((resolve) => {
    img.addEventListener('load', resolve, { once:true });
    img.addEventListener('error', resolve, { once:true });
  })));
  const fontChecks = ${JSON.stringify([
    ...(baseTheme.headingFontDataUrl ? [{ key: 'heading', family: 'A47SelectedHeading', weight: baseTheme.headingFontWeight ?? 800 }] : []),
    ...(baseTheme.bodyFontDataUrl ? [{ key: 'body', family: 'A47SelectedBody', weight: baseTheme.bodyFontWeight ?? 500 }] : []),
    ...(baseTheme.bodyBoldFontDataUrl ? [{ key: 'bodyBold', family: 'A47SelectedBody', weight: baseTheme.bodyBoldFontWeight ?? 700 }] : []),
    ...(baseTheme.accentFontDataUrl ? [{ key: 'accent', family: 'A47SelectedAccent', weight: baseTheme.accentFontWeight ?? 700 }] : []),
  ])};
  const fontReady = document.fonts
    ? Promise.all([
        ...fontChecks.map((font) => document.fonts.load(font.weight + ' 48px "' + font.family + '"')),
        document.fonts.ready,
      ])
    : Promise.resolve();
  Promise.all([fontReady, imageReady]).then(() => {
    const fontStatus = {};
    for (const font of fontChecks) {
      const loaded = !document.fonts || document.fonts.check(font.weight + ' 48px "' + font.family + '"');
      fontStatus[font.key] = loaded;
      document.documentElement.dataset[font.key + 'FontLoaded'] = String(loaded);
    }
    for (const key of ['heading', 'body', 'bodyBold', 'accent']) {
      if (!(key in fontStatus)) document.documentElement.dataset[key + 'FontLoaded'] = 'false';
    }
    document.documentElement.dataset.fontLoadStatus = JSON.stringify(fontStatus);
    applyFit();
  });
})();
</script>
</body>
</html>`
}
