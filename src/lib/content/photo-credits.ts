/**
 * ENG-845 — web-found photo credits travel in the post CAPTION, never on the slide.
 *
 * Andre, 26 Sept 2026: "Caption only". A photo the web photo search found (ENG-757 C) used to be
 * credited with a small "Photo: outlet" pill drawn on the slide; now the slide stays clean and the
 * caption carries one "Photo: outlet" line per distinct outlet, fitted inside the same caption
 * budget as the `Sources:` block (`applyCaptionSources`).
 *
 * ── Where the credits are read from ──
 * `content_outputs.carousel_copy.render_metadata.qa_snapshot` — a SERVER-OWNED record, never a
 * request field. `select_content_render_variant` projects the selected variant's snapshot there in
 * the same statement that projects its pixels into `generated_image_urls` (the files every publish
 * surface uploads), so the credits describe exactly the pictures that ship, and the QA gate reads
 * the same record.
 *
 * Two snapshot shapes exist and both are read:
 *  - layered (`html_css`): `slides[].asset.{reasonCode, sourceUrl, credit, rendered}` plus the
 *    slide's lifted `reasonCodes` (`web_photo_placed`);
 *  - painted (`ai_reference`): `slides[].content_asset.{reason_code, source_url, credit, reason_codes}`.
 * A record written before `credit` was persisted falls back to the photo page's host — the same
 * host `webPhotoCreditLine` would have printed.
 *
 * ENG-1978 (prod 22c79ae2, 8 Nov: a Reuters photo from a cited cyprus-mail.com article went
 * full-bleed through the photo window with no credit anywhere) — EVERY real photo on a shipped
 * slide is credited, not only web-found ones: a photo from a cited article (or the main photo of a
 * pasted link) names its outlet, falling back to the article's site. Left uncredited: a photo the
 * operator supplied (it is theirs) and a still from the deck's own video (ENG-1893: the video is the
 * piece's cited source, so its Sources line already names it).
 *
 * Pure and dependency-free on purpose: the detail route and the publish gate both call it, and it
 * must never pull the renderer (and sharp) into a client bundle.
 */

/** The asset reason code of a photo the web photo search found (`resolveRealAsset`). */
const WEB_SEARCH_REASON = 'web_search_relevant_image'
/** The review note every web-found photo carries (`WEB_PHOTO_PLACED` in render-html-carousel). */
const WEB_PHOTO_PLACED = 'web_photo_placed'
/** An outlet longer than this is not a publisher name; it is cut rather than printed whole. */
const MAX_OUTLET_CHARS = 80
/**
 * ENG-2401 — an unlabelled credit with more words than this is an article's headline, not a
 * publisher name. A cited photo recorded before ENG-2401 carried its article's headline when the
 * source had no publisher name (staging 5dd61d9c: "Kanye West's January 2 Abu Dhabi Concert: Plans
 * for a 360-Degree Stadium Show" under a studio portrait); such a record is credited to the page's
 * site instead. Every credit written since is labelled ("Photo: …") and printed as recorded, so a
 * licence's author and terms ("Photo: A / Wikimedia Commons, CC BY-SA 4.0") are never touched.
 */
const MAX_UNLABELLED_OUTLET_WORDS = 6

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function hasCode(value: unknown, code: string): boolean {
  return Array.isArray(value) && value.includes(code)
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

/** A free-licence photo's attribution ("Author / Flickr via Openverse, CC BY 2.0"): its terms require it whole. */
const LICENCE_CREDIT = /\s\/\s|\bCC[\s-]?(?:BY|0)\b|creative commons|public domain/i

/**
 * The name a recorded credit gives: the credit minus its "Photo:" label; '' when there is none, or
 * when it is an article's headline (`MAX_UNLABELLED_OUTLET_WORDS`). A video still's own line ("Still
 * from X (YouTube)") and a licence's attribution are never headlines, however long.
 */
export function creditedOutlet(credit: string): string {
  const recorded = credit.replace(/\s+/g, ' ').trim()
  const named = recorded.replace(/^photo\s*:\s*/i, '').trim()
  const headline = named === recorded
    && !STILL_CREDIT.test(named)
    && !LICENCE_CREDIT.test(named)
    && named.split(' ').length > MAX_UNLABELLED_OUTLET_WORDS
  return headline ? '' : named
}

/** The outlet a credit names (`creditedOutlet`), else the page host — never an article's headline. */
function outletOf(credit: string, sourceUrl: string): string {
  const outlet = (creditedOutlet(credit) || hostOf(sourceUrl)).replace(/^www\./i, '')
  return outlet.length > MAX_OUTLET_CHARS ? outlet.slice(0, MAX_OUTLET_CHARS).trim() : outlet
}

interface WebPhotoSlide {
  position: number
  outlet: string
  /** ENG-891 — `redraw`: the slide is an illustration the painter redrew from this photo. */
  kind: 'photo' | 'redraw'
}

/** A photo the operator supplied (`resolveOperatorAsset`): theirs, so never credited to an outlet. */
const OPERATOR_UPLOAD_REASON = 'operator_upload_selected'
/** ENG-2326 — the brand's own saved product photo (`brand-product-pictures.ts`): its own, never credited. */
const BRAND_PRODUCT_REASON = 'brand_product_photo'
/** The id prefix of an operator photo's candidate (`OPERATOR_PHOTO_ID_PREFIX` in render-html-carousel). */
const OPERATOR_CANDIDATE_PREFIX = 'operator-photo-'
/** The id prefix of a video still's candidate (`SOURCE_VIDEO_STILL_ID_PREFIX`). */
const VIDEO_STILL_CANDIDATE_PREFIX = 'video-still-'
/** A video still's credit as `source-video-stills.ts` writes it ("Still from X (YouTube)"). */
const STILL_CREDIT = /^still from\s/i

/**
 * ENG-1978 — the credit of a real photo that is not web-found (a cited article's, a pasted link's
 * main photo): the recorded credit, else the article's site, so a news photo is never silently
 * uncredited. Null for a still from the deck's own video (see the header).
 */
function sourcePhotoCredit(position: number, credit: string, sourceUrl: string, candidateId = ''): WebPhotoSlide | null {
  if (candidateId.startsWith(VIDEO_STILL_CANDIDATE_PREFIX) || STILL_CREDIT.test(credit.trim())) return null
  return { position, outlet: outletOf(credit, sourceUrl) || 'web', kind: 'photo' }
}

/** ENG-891 — the painted record's reason code on a slide redrawn from an approved photo. */
const REDRAWN_REASON = 'photo_redrawn_in_style'

/**
 * ENG-891 — the caption line for a slide the painter redrew from a web-found photo. A free-licence
 * photo (CC BY needs its author, licence and a note that it was changed) names its author and
 * licence; a news or official photo names its outlet.
 */
export function redrawCreditLine(outlet: string): string {
  return /wikimedia commons/i.test(outlet)
    ? `Illustration based on a photo by ${outlet}`
    : `Illustration based on a photo from ${outlet}`
}

function webPhotoOnSlide(value: unknown, index: number): WebPhotoSlide | null {
  const slide = record(value)
  const position = typeof slide.position === 'number' ? slide.position : index + 1
  // A slide that did not render carries no picture to credit.
  if (slide.rendered === false || slide.status === 'failed') return null

  // Layered snapshot (`buildCarouselQaSnapshot`).
  const asset = record(slide.asset)
  if (Object.keys(asset).length > 0) {
    const web = asset.reasonCode === WEB_SEARCH_REASON || hasCode(slide.reasonCodes, WEB_PHOTO_PLACED)
    // `rendered: false` — the layout had no picture box, so the photo never reached the slide.
    if (asset.rendered === false) return null
    if (web) {
      const outlet = outletOf(stringOf(asset.credit), stringOf(asset.sourceUrl))
      return { position, outlet: outlet || 'web', kind: 'photo' }
    }
    if (asset.type === 'real_photo' && asset.reasonCode !== OPERATOR_UPLOAD_REASON && asset.reasonCode !== BRAND_PRODUCT_REASON) {
      return sourcePhotoCredit(position, stringOf(asset.credit), stringOf(asset.sourceUrl), stringOf(asset.candidateId))
    }
    return null
  }

  // Painted snapshot (`render-ai-reference-carousel`'s per-slide record).
  const content = record(slide.content_asset)
  // ENG-1819 — the template left the photo off (its picture box was a strip): nothing to credit.
  if (content.rendered === false) return null
  if (content.reason_code === WEB_SEARCH_REASON || hasCode(content.reason_codes, WEB_PHOTO_PLACED)) {
    const outlet = outletOf(stringOf(content.credit), stringOf(content.source_url))
    return { position, outlet: outlet || 'web', kind: 'photo' }
  }
  // ENG-1978 — a cited article's photo (here: placed full-bleed through the photo window) is credited too.
  if (content.asset_type === 'real_photo' && content.reason_code !== OPERATOR_UPLOAD_REASON && content.reason_code !== BRAND_PRODUCT_REASON) {
    return sourcePhotoCredit(position, stringOf(content.credit), stringOf(content.source_url))
  }
  // ENG-891 — a slide redrawn from a photo (web-found or cited): not the photo, but made from it.
  const redraw = record(content.redraw_source)
  if (content.reason_code === REDRAWN_REASON && (redraw.web_photo === true || stringOf(redraw.credit) || stringOf(redraw.source_url))) {
    const outlet = outletOf(stringOf(redraw.credit), stringOf(redraw.source_url))
    return { position, outlet: outlet || 'web', kind: 'redraw' }
  }
  return null
}

/**
 * ENG-1893 — the web-found photos a several-panel slide shows in its other panels (the painted
 * record's `content_asset.extra_photos`, written only for photos the composite placed).
 */
function extraWebPhotosOnSlide(value: unknown, index: number): WebPhotoSlide[] {
  const slide = record(value)
  const position = typeof slide.position === 'number' ? slide.position : index + 1
  if (slide.rendered === false || slide.status === 'failed') return []
  const content = record(slide.content_asset)
  if (content.rendered === false || !Array.isArray(content.extra_photos)) return []
  return content.extra_photos.flatMap((entry) => {
    const extra = record(entry)
    if (extra.web_photo === true) {
      return [{ position, outlet: outletOf(stringOf(extra.credit), stringOf(extra.source_url)) || 'web', kind: 'photo' as const }]
    }
    // ENG-1978 — a further panel's cited photo is credited too; the operator's own is not.
    if (stringOf(extra.candidate_id).startsWith(OPERATOR_CANDIDATE_PREFIX)) return []
    if (!stringOf(extra.credit) && !stringOf(extra.source_url)) return []
    const credit = sourcePhotoCredit(position, stringOf(extra.credit), stringOf(extra.source_url), stringOf(extra.candidate_id))
    return credit ? [credit] : []
  })
}

/**
 * One "Photo: outlet" line per distinct outlet among the real photos on the carousel that ships
 * (ENG-1978: web-found and cited alike, not the operator's own), in slide order (ENG-1893: every
 * panel's photo) — and (ENG-891) one "Illustration based on a photo by/from …" line per
 * distinct source of a slide the painter redrew from a web-found photo. Empty when the carousel used
 * no web-found photo (or is not a carousel).
 */
export function webPhotoCreditLines(carouselCopy: unknown): string[] {
  const snapshot = record(record(record(carouselCopy).render_metadata).qa_snapshot)
  const slides = Array.isArray(snapshot.slides) ? snapshot.slides : []
  const found = slides
    .flatMap((slide, index) => [webPhotoOnSlide(slide, index), ...extraWebPhotosOnSlide(slide, index)])
    .filter((slide): slide is WebPhotoSlide => slide !== null)
    .sort((a, b) => a.position - b.position)
  const seen = new Set<string>()
  const lines: string[] = []
  for (const { outlet, kind } of found) {
    const key = `${kind}:${outlet.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(kind === 'redraw' ? redrawCreditLine(outlet) : `Photo: ${outlet}`)
  }
  return lines
}

/** The credit lines as the caption carries them, one per line; '' when there are none. */
export function formatPhotoCreditBlock(lines: string[]): string {
  return lines.join('\n')
}

/**
 * ENG-1358 (Andre, 20 Oct) — the caption's line when at least one shipped slide carries a photo-style
 * AI picture. Exactly once per caption: `applyCaptionSources` appends it only when the caption does
 * not already hold it, and reads it from the shipping render every time, so a re-render or a second
 * publish never adds a second one (and a re-render with no such slide adds none).
 */
export const AI_PICTURE_CAPTION_LINE = 'Some images are AI-generated.'

/**
 * ENG-1358 — does this shipped slide carry a photo-style AI picture? Both snapshot shapes:
 *  - layered: the generated story picture's `asset.imageRegister: 'photographic'`, when it reached the slide;
 *  - painted: the slide's `picture_register: 'photographic'`, which the painter writes only on a paint
 *    that shipped in that register with a picture on it (never a text-only template or the flat icon).
 */
export function slideShipsAiPhotoStylePicture(value: unknown): boolean {
  const slide = record(value)
  if (slide.rendered === false || slide.status === 'failed') return false
  // ENG-2231 (Andre, 22 Nov) — an AI likeness of a real person, photo-real or drawn: the caption always says so.
  const codes = [slide.reasonCodes, slide.reason_codes].flatMap((list) => (Array.isArray(list) ? list : []))
  if (codes.includes('ai_person_likeness') || codes.includes('person_drawn_from_photo')) return true
  const asset = record(slide.asset)
  if (Object.keys(asset).length > 0) {
    return asset.type === 'ai_fallback' && asset.imageRegister === 'photographic' && asset.rendered !== false
  }
  return slide.picture_register === 'photographic'
}

/** ENG-1358 — `[AI_PICTURE_CAPTION_LINE]` when the carousel that ships has a photo-style AI picture; else `[]`. */
export function aiPictureCaptionLines(carouselCopy: unknown): string[] {
  const snapshot = record(record(record(carouselCopy).render_metadata).qa_snapshot)
  const slides = Array.isArray(snapshot.slides) ? snapshot.slides : []
  return slides.some(slideShipsAiPhotoStylePicture) ? [AI_PICTURE_CAPTION_LINE] : []
}
