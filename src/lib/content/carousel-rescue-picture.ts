import type { CostAttribution } from '@/lib/ai/usage-meter'
import { CAROUSEL_STORY_PICTURE_SETTINGS } from '@/lib/content/carousel-ai-models'
import { personLikenessOf, type CarouselRenderSlide, type CarouselSlideAssetDecision } from '@/lib/content/carousel-render-contract'
import { AI_PERSON_LIKENESS_REFUSED_CODE, PERSON_CHECK_CODES } from '@/lib/content/no-photo-picture-subject'
import { searchPexelsPhotos } from '@/lib/content/pexels-photos'
import { resolveAiAsset } from '@/lib/content/render-html-carousel'
import { fetchSourcePhotoDetailed } from '@/lib/content/source-photo-validation'

/**
 * ENG-2038 (Andre, 11 Nov: "No slide should be empty or have no images. Either search online for
 * high-quality real images, use stock images from Pexels, or use AI to generate them") — the picture
 * for a slide the brand template is about to draw with none: a painted slide that failed, was refused,
 * or whose picture could not be checked. Before this, that slide shipped as words on a bare page.
 *
 * Pexels first (about a second, free); then, with time left, a photo-style AI picture (GPT Image 2.5
 * Flare) of objects and setting only, under the same figure rules as every story picture: it never
 * shows a person the story names. Null when neither could be had; the caller then draws what it drew
 * before.
 */

export const RESCUE_STOCK_PHOTO_CODE = 'rescue_stock_photo'
export const RESCUE_AI_PICTURE_CODE = 'rescue_ai_picture'
/** The AI picture is tried only with at least this long left before the render's deadline. */
export const RESCUE_AI_MIN_LEFT_MS = 60_000
const RESCUE_AI_MAX_MS = 90_000
const RESCUE_RESERVE_MS = 20_000

const STOP = new Set(['a', 'an', 'the', 'of', 'to', 'from', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'was', 'with', 'by', 'at', 'as', 'its', 'it', 'this', 'that', 'how', 'why', 'what', 'who', 'whos', 'new', 'will', 'be', 'has', 'have'])

/** A short search phrase from a slide's words: its first few content words. PURE. */
export function searchPhraseFrom(text: string, max = 5): string {
  return text
    .replace(/[’']s\b/gi, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word && !STOP.has(word.toLowerCase()) && !/^\d+$/.test(word))
    .slice(0, max)
    .join(' ')
}

/** The Pexels queries for one slide, most wanted first: the reviewer's note, the desk's own queries, its words. PURE. */
export function rescueQueriesFor(slide: Pick<CarouselRenderSlide, 'headline' | 'body'>, extra: readonly string[] = []): string[] {
  const seen = new Set<string>()
  return [...extra, searchPhraseFrom(slide.headline), searchPhraseFrom(slide.body ?? '')]
    .map((query) => query.replace(/\s+/g, ' ').trim())
    .filter((query) => {
      const key = query.toLowerCase()
      if (query.length < 3 || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

export interface RescuedPicture {
  kind: 'stock' | 'ai'
  resolvedImageUrl: string
  asset: CarouselSlideAssetDecision
}

/** The Pexels step's own limit: it runs when a paint has often used most of the window. */
const RESCUE_STOCK_MAX_MS = 15_000
const RESCUE_STOCK_MIN_LEFT_MS = 8_000

/**
 * Review — a stock photo is never put on a slide that names a person or one of the story's protected
 * names: nothing checked it is them. ENG-2231 — nor on a slide meant to show a real person's likeness:
 * a stranger's stock photo would be presented as them. PURE.
 */
export function stockPhotoAllowed(slide: Pick<CarouselRenderSlide, 'asset'>): boolean {
  const kind = slide.asset.subjectKind as string | undefined
  return slide.asset.figureBan !== 'slide' && kind !== 'named_person' && !personLikenessOf(slide.asset)
}

async function stockPicture(slide: CarouselRenderSlide, queries: string[], options: { maxMs: number; avoid?: Set<string> }): Promise<RescuedPicture | null> {
  const signal = AbortSignal.timeout(options.maxMs)
  const timedOut = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }))
  const search = (async () => {
    const found = await searchPexelsPhotos({ queries, limit: 4 }).catch(() => null)
    const photos = (found?.photos ?? []).filter((photo) => !options.avoid?.has(photo.sourceUrl))
    // All downloaded side by side; the first usable one in Pexels' order wins.
    const fetched = await Promise.all(photos.map((photo) => fetchSourcePhotoDetailed(photo.imageUrl).catch(() => null)))
    const index = fetched.findIndex((result) => result !== null && 'bytes' in result)
    return index < 0 ? null : { photo: photos[index], bytes: (fetched[index] as { bytes: Buffer }).bytes }
  })()
  const picked = await Promise.race([search, timedOut])
  if (!picked) return null
  const { photo, bytes } = picked
  options.avoid?.add(photo.sourceUrl)
  // ENG-2231 — a stock photo is never a likeness (nor, ENG-2385, the portrait it replaced): it carries neither hold.
  const asset = { ...slide.asset }
  delete asset.personLikeness
  return {
    kind: 'stock',
    resolvedImageUrl: `data:image/jpeg;base64,${bytes.toString('base64')}`,
    asset: {
      ...asset,
      assetType: 'real_photo',
      reasonCode: 'web_search_relevant_image',
      sourceUrl: photo.sourceUrl,
      credit: `Photo: ${photo.outlet ?? 'Pexels'}`,
      // Its own review code: a stock photo nothing matched to the slide, never a verified news photo.
      reasonCodes: Array.from(new Set([...(slide.asset.reasonCodes ?? []).filter((code) => !PERSON_CHECK_CODES.includes(code)), RESCUE_STOCK_PHOTO_CODE])),
    },
  }
}

export async function rescueSlidePicture(params: {
  slide: CarouselRenderSlide
  total: number
  articleTitle: string
  /** The reviewer's note for the slide and the desk's queries for it, most wanted first. */
  queries?: readonly string[]
  /** ENG-2061 — the reviewer's picture note: the AI picture shows it. */
  pictureWanted?: string
  deadlineAt?: number
  /** Some slide of the deck names someone: the AI picture gets the figure check. */
  deckNamesPeople?: boolean
  /** ENG-2326 — a product brand's deck: no stock photo (nothing checked it for another company's product), and the AI picture is told so. */
  brandProductNote?: string
  /** ENG-2418 — the brand's saved product photo (a data URL) for a slide about exactly that product, and how to draw from it. */
  productPhoto?: { url: string; note: string }
  /** Pexels pages already on another slide of this render: never placed twice. */
  avoidStock?: Set<string>
  attribution?: CostAttribution
  /** ENG-2229 — where the slide's words will sit (% of its height): the AI picture keeps that band calm. */
  textBand?: { top: number; bottom: number }
  /** ENG-2229 — an "illustrations only" deck's picture is drawn artwork, never a stock photo. Absent: photographic. */
  pictureRegister?: 'photographic' | 'illustration'
  /** Tests: the two sources. */
  deps?: { stock?: typeof stockPicture; ai?: typeof resolveAiAsset }
}): Promise<RescuedPicture | null> {
  const { slide } = params
  const left = () => (params.deadlineAt === undefined ? RESCUE_AI_MAX_MS + RESCUE_RESERVE_MS : params.deadlineAt - Date.now())
  const register = params.pictureRegister ?? 'photographic'
  // A slide to be drawn from the brand's product photo never takes a stock photo nothing checked (ENG-2421).
  if (register === 'photographic' && !params.brandProductNote && !params.productPhoto && stockPhotoAllowed(slide) && left() >= RESCUE_STOCK_MIN_LEFT_MS) {
    const maxMs = Math.max(1_000, Math.min(RESCUE_STOCK_MAX_MS, left() - RESCUE_STOCK_MIN_LEFT_MS / 2))
    const stock = await (params.deps?.stock ?? stockPicture)(slide, rescueQueriesFor(slide, params.queries), { maxMs, ...(params.avoidStock ? { avoid: params.avoidStock } : {}) }).catch(() => null)
    if (stock) return stock
  }
  const leftMs = left()
  if (leftMs < RESCUE_AI_MIN_LEFT_MS) return null
  const budgetMs = Math.min(RESCUE_AI_MAX_MS, leftMs - RESCUE_RESERVE_MS)
  // ENG-2231 — a slide meant to show a real person's likeness gets that likeness (held), never the note painted unheld.
  const likeness = personLikenessOf(slide.asset)
  const painted = await (params.deps?.ai ?? resolveAiAsset)({
    position: slide.position,
    total: params.total,
    articleTitle: params.articleTitle,
    headline: slide.headline,
    body: slide.body ?? '',
    ...(params.pictureWanted ? { pictureWanted: params.pictureWanted } : {}),
    ...(params.brandProductNote || params.productPhoto
      ? { brandProductNote: [params.brandProductNote, params.productPhoto?.note].filter(Boolean).join(' ') }
      : {}),
    brandContext: '',
    referenceImageUrls: [],
    ...(params.productPhoto ? { contentReferenceUrls: [params.productPhoto.url] } : {}),
    ...(slide.asset.subjectKind ? { subjectKind: slide.asset.subjectKind } : {}),
    personConfirmed: slide.asset.figureBan === 'slide' || Boolean(likeness),
    ...(likeness ? { personLikeness: likeness.names } : {}),
    deckNamesPeople: params.deckNamesPeople ?? true,
    fallbackReason: 'no_eligible_real_image',
    candidateCount: 0,
    model: CAROUSEL_STORY_PICTURE_SETTINGS.model,
    fallbackModels: [],
    resolution: '1K',
    budgetMs,
    stageDeadlineAt: Date.now() + budgetMs,
    pictureRegister: register,
    ...(params.textBand ? { textBand: params.textBand } : {}),
    ...(params.attribution ? { attribution: params.attribution } : {}),
  }).catch(() => null)
  if (!painted?.resolvedImageUrl) return null
  // ENG-2231 PR B review — a slide whose person every model refused keeps that note (and its sentence) on the rescue.
  const refusedPerson = slide.asset.reasonCodes?.includes(AI_PERSON_LIKENESS_REFUSED_CODE) === true
  return {
    kind: 'ai',
    resolvedImageUrl: painted.resolvedImageUrl,
    asset: {
      ...painted.asset,
      reasonCodes: Array.from(new Set([...(painted.asset.reasonCodes ?? []), RESCUE_AI_PICTURE_CODE, ...(refusedPerson ? [AI_PERSON_LIKENESS_REFUSED_CODE] : [])])),
      ...(refusedPerson && slide.asset.rationale ? { rationale: painted.asset.rationale ? `${slide.asset.rationale} ${painted.asset.rationale}` : slide.asset.rationale } : {}),
    },
  }
}
