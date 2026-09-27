/**
 * ENG-859 — where an article's pictures are, read off `content_outputs.hero_image`.
 *
 * An article's words are saved and shown as soon as they pass the gates; its cover picture and the
 * pictures inside the body are made afterwards by a background Workflow DevKit job
 * (`src/workflows/article-pictures.ts`). That job records its progress on the SAME jsonb it has
 * always written the cover to, so no migration was needed and every reader already selects it:
 *
 *   { status: 'generating' }                              the cover is being made
 *   { status: 'completed' | 'failed', …, body_images: 'pending' }
 *                                                         the cover is settled; the pictures inside
 *                                                         the article are still being added
 *   { status: 'completed' | 'failed', …, body_images: 'done' | 'failed' } (or no key)
 *                                                         finished
 *
 * ─── WHY APPROVAL AND PUBLISHING WAIT ───
 *
 * The compliance approval fingerprint hashes `hero_image` AND the body (`compliance/gate.ts`,
 * `loadPieceArtifact`). A picture landing after the fingerprint was taken would make every publish
 * refuse as a hash mismatch, and a non-regulated piece would go out without the pictures it was
 * about to get. So every approval and publish surface asks {@link articlePicturesPending} first.
 *
 * `failed` is NOT pending: a cover that could not be made is a finished (picture-less) piece, and
 * holding approval on it would dead-end the operator. The cron sweep
 * (`/api/cron/article-pictures-sweep`) turns a job that died into `failed`, so pending always ends.
 *
 * Deliberately free of server-only imports: the detail panel and the docx button read it too.
 */

export type ArticlePicturesPhase =
  /** No picture job on this piece: not a text piece, or a row that never had a cover. */
  | 'none'
  /** The cover is still being made. */
  | 'cover_pending'
  /** The cover is settled (made or failed); the pictures inside the article are still being added. */
  | 'body_pending'
  /** Finished, with a cover. */
  | 'done'
  /** Finished, without a cover: it could not be made, or its job never finished. */
  | 'cover_failed'

function record(heroImage: unknown): Record<string, unknown> | null {
  return heroImage && typeof heroImage === 'object' && !Array.isArray(heroImage)
    ? (heroImage as Record<string, unknown>)
    : null
}

export function articlePicturesPhase(heroImage: unknown): ArticlePicturesPhase {
  const hero = record(heroImage)
  if (!hero) return 'none'
  if (hero.status === 'generating') return 'cover_pending'
  if (hero.body_images === 'pending') return 'body_pending'
  if (hero.status === 'failed') return 'cover_failed'
  // A legacy row whose status is something else but which carries a picture still shows it.
  if (hero.status === 'completed' || typeof hero.image_url === 'string') return 'done'
  return 'none'
}

/** True while the piece's pictures are still being made — approval, publishing and export wait. */
export function articlePicturesPending(heroImage: unknown): boolean {
  const phase = articlePicturesPhase(heroImage)
  return phase === 'cover_pending' || phase === 'body_pending'
}

export type ArticlePicturesAction = 'approve' | 'submit' | 'publish'

/**
 * The refusal an approval, compliance submit or publish surface returns while the pictures are
 * pending, or null when it may proceed. One sentence per verb so the operator is told what to do.
 */
export function articlePicturesRefusal(
  heroImage: unknown,
  action: ArticlePicturesAction,
): string | null {
  return articlePicturesPending(heroImage) ? articlePicturesWaitMessage(action) : null
}

/** The sentence itself, for a caller that has already decided the pictures are pending. */
export function articlePicturesWaitMessage(action: ArticlePicturesAction): string {
  const next = action === 'publish'
    ? 'Publish it'
    : action === 'submit'
      ? 'Send it for approval'
      : 'Approve it'
  return (
    `This article's pictures are still being made. ${next} once they are in — `
    + 'usually within a minute or two.'
  )
}

/** The machine-readable code every surface uses beside {@link articlePicturesRefusal}. */
export const ARTICLE_PICTURES_PENDING_CODE = 'pictures_pending'

/** Short, for a disabled Approve button. */
export const ARTICLE_PICTURES_APPROVE_WAIT = 'Approve opens when the pictures are in'

/** Short, for the disabled .docx download. */
export const ARTICLE_PICTURES_EXPORT_WAIT = 'The download opens when the pictures are in'
