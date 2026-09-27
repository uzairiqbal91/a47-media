/**
 * ENG-859 — a machine-readable marker that an article's pictures are still being made.
 *
 * Since ENG-859 `generate_full_pipeline` returns as soon as an article is saved and gated; its cover
 * picture and in-body pictures arrive a minute or two later from a background job. A model told
 * "the article is done" compresses that into "the article, with its pictures, is done" — the
 * ENG-176 round-2 lesson behind `graphic-queued-honesty.ts` — so the fact rides a FIELD the system
 * prompt points at, not a clause in prose.
 *
 * ⚠ Same wiring rule as its siblings: TWO producers (`executeGenerateFullPipeline` in
 * `agent-tools.ts` and the durable `finalize` in `effects/handlers/content.ts`, which is what live
 * chat runs) and TWO output-contract layers (`TOOL_OUTPUT_SCHEMAS` and
 * `TOOL_SAFE_OUTPUT_CONTRACTS`). Both layers strip undeclared keys.
 */
import { articlePicturesPhase } from '@/lib/content/article-pictures-state'

export const COVER_PICTURE_PENDING_NOTE =
  'The article is SAVED and ready to read, but its cover picture is still being made in the '
  + 'background (and, for an article, the pictures inside it after that). They appear on the piece '
  + 'by themselves, usually within a minute or two. Tell the operator the article is ready to read '
  + 'and the cover picture is still coming. Do NOT say the cover or the pictures are done, and do '
  + 'not describe them. Approving and publishing open once the pictures are in.'

export const BODY_PICTURES_PENDING_NOTE =
  'The article is SAVED and its cover picture is in, but the pictures inside the article are still '
  + 'being added in the background, usually within a minute or two. Tell the operator the pictures '
  + 'inside the article are still coming. Approving and publishing open once they are in.'

export const COVER_PICTURE_FAILED_NOTE =
  'The article is saved and complete, but its cover picture could not be made. Tell the operator '
  + 'plainly that the piece has no cover picture. Do not describe a cover.'

export type CoverPictureFields = {
  coverPicture: {
    status: 'pending' | 'failed'
    note: string
  }
}

/** The fields to merge into the pipeline result, from the row's `hero_image`. Nothing when settled. */
export function coverPictureFields(heroImage: unknown): CoverPictureFields | Record<string, never> {
  switch (articlePicturesPhase(heroImage)) {
    case 'cover_pending':
      return { coverPicture: { status: 'pending', note: COVER_PICTURE_PENDING_NOTE } }
    case 'body_pending':
      return { coverPicture: { status: 'pending', note: BODY_PICTURES_PENDING_NOTE } }
    case 'cover_failed':
      return { coverPicture: { status: 'failed', note: COVER_PICTURE_FAILED_NOTE } }
    default:
      return {}
  }
}
