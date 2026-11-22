import { readOperatorPhotoRefs, type CarouselPhotoPolicy } from '@/lib/content/format-intent'
import { resolveWorkspaceReferences } from '@/lib/workspace/workspace-references'

/**
 * ENG-757 B — the operator's `slide_photos`, guard-checked. Throws with the remedy in the message
 * (the same lesson as `reference_images`: a bare refusal made the model retry without the field
 * and call the result what the operator asked for).
 */
export function resolveOperatorSlidePhotos(
  raw: unknown,
  workspaceId: string,
  photoPolicy?: CarouselPhotoPolicy,
): string[] | undefined {
  const refs = readOperatorPhotoRefs(raw)
  if (!refs) return undefined
  // ENG-761 — "illustrations only" and "put this photo on the slide" cannot both be honoured.
  if (photoPolicy === 'illustrations_only' || photoPolicy === 'illustrations_with_people') {
    throw new Error(
      `photo_policy "${photoPolicy}" and slide_photos contradict each other, so the piece was NOT generated. `
      + 'Ask the operator which they want: their photo placed on the slides (omit photo_policy), or every '
      + 'slide illustrated (omit slide_photos). Do NOT pick for them.',
    )
  }
  const checked = resolveWorkspaceReferences(refs, workspaceId)
  if (!checked.ok) {
    throw new Error(
      `Slide photo "${checked.bad}" is not one of this workspace's own uploads, so the piece was NOT generated. `
      + 'Do NOT retry this generation without slide_photos, and do NOT tell the operator their photo is on '
      + 'the slides. Use only a path from the attachment list in their message; if none is listed, ask '
      + 'them to attach the photo again — chat uploads are kept about 24 hours.',
    )
  }
  return checked.refs.map((reference) => `${reference.bucket}/${reference.path}`)
}

const OPERATOR_LOGO_EXTENSION = /\.(png|jpe?g|webp|gif|svg)$/i

/**
 * ENG-979 — the operator's `logo_image`, guard-checked. Carousel only: any other modality is
 * refused with the remedy (silently dropping it would let the model tell the operator their logo is
 * on a piece that shows the brand kit's). Returns the `{bucket}/{path}` ref.
 */
export function resolveOperatorLogo(
  raw: unknown,
  workspaceId: string,
  modality: string,
): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  if (modality !== 'carousel') {
    throw new Error(
      `logo_image works on carousels only, so the piece was NOT generated: a ${modality} piece uses the `
      + 'brand kit\'s logo. Tell the operator plainly. Do NOT retry with the logo passed as reference_images '
      + '(that only steers the look), and do not say their logo is on it.',
    )
  }
  const checked = resolveWorkspaceReferences([raw.trim()], workspaceId)
  if (!checked.ok) {
    throw new Error(
      `Logo "${checked.bad}" is not one of this workspace's own uploads, so the piece was NOT generated. `
      + 'Do NOT retry this generation without logo_image, and do NOT tell the operator their logo is on '
      + 'the slides. Use only a path from the attachment list in their message; if none is listed, ask '
      + 'them to attach the logo again — chat uploads are kept about 24 hours.',
    )
  }
  const [reference] = checked.refs
  // Review, round 1 — a brand-kit path can name a font or a document; it would fail at the stamp and,
  // the painter never seeing the file, the deck would ship with no logo at all.
  if (!OPERATOR_LOGO_EXTENSION.test(reference.path)) {
    throw new Error(
      `Logo "${raw.trim().slice(0, 120)}" is not an image (PNG, JPEG, WebP, GIF or SVG), so the piece was NOT generated. `
      + 'Ask the operator to attach the logo as an image; do NOT retry without logo_image.',
    )
  }
  return `${reference.bucket}/${reference.path}`
}

/**
 * ENG-979 — the operator's logo is never a slide photo (ENG-983: it must not enter the photo pool)
 * and never a style reference (prod dd25afc0: the logo passed as `reference_images` styled the whole
 * deck and no slide showed it). Drops the logo's ref from a list of `{bucket}/{path}` refs; a list
 * left empty is undefined, as if it had never been passed.
 */
export function withoutOperatorLogo(refs: string[] | undefined, operatorLogo: string | undefined): string[] | undefined {
  if (!refs || !operatorLogo) return refs
  const kept = refs.filter((ref) => ref !== operatorLogo)
  return kept.length > 0 ? kept : undefined
}
