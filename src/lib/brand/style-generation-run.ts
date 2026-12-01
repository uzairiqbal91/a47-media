/**
 * ENG-1543 — read a reference, plan five sets, paint them, save the one that was chosen.
 * Words on a slide come from an approved piece. The logo file is composited after the paint.
 */
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'

import { DEFAULT_GPT_IMAGE_MODEL, FALLBACK_RUNG_RESERVE_MS, GRAPHIC_MODEL_SELECTED_CEILING_MS } from '@/lib/ai/graphic-ladder-limits'
import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import { isAllowedImageHost } from '@/lib/ai/ai-image-models'
import { callOpenRouter, callOpenRouterVisionWithFinishReason, GEMINI_FLASH_LATEST_MODEL, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { STYLE_GENERATOR_OWNER_OR_STAFF, styleActorStillAuthorised } from '@/lib/brand/style-generation-role'
import { linesStillHardToRead } from '@/lib/brand/text-contrast'
import {
  classifyStylePaintFailure,
  createStylePaintCostTally,
  rungsMayHavePainted,
  runChargedPaint,
  StylePaintNeedsAnotherAttempt,
  type StylePaintCostTally,
} from '@/lib/brand/style-generation-charge'
import {
  currentVariation,
  isStyleLetter,
  STYLE_REFINES_PER_SET,
  styleGenerationActive,
  styleGenerationView,
  stylePaintStateSchema,
  STYLE_LETTERS,
  type RefineStyleVariationBody,
  type StyleGenerationInputs,
  type StyleGenerationView,
  type StyleLetter,
  type StylePaintState,
  type StyleSlideCheck,
  UNSAVED_LETTER_REMOVED,
} from '@/lib/brand/style-generation-contract'
import { claimDedupedStylePicture } from '@/lib/brand/style-round-touch'
import { blankExamplePng, checkLogoArea, fitPaintedToCarousel, greyReferencePng, layLogoOnPaintedSlide, measureExamplePage } from '@/lib/brand/style-generation-logo'
import {
  approvedPreviewFromPiece,
  buildVariationPlan,
  carouselPaintSize,
  checkPlannedBoxes,
  describeExample,
  describeLook,
  logoAreaRepaintHint,
  letterRecipe,
  paintColours,
  pickPreviewStory,
  readableRepaintHint,
  parseRefinePlan,
  readingFromReference,
  REFINE_PLAN_SYSTEM,
  refinePlanUserPrompt,
  refineSlidePrompt,
  seedreamStylePaintSize,
  setSettleCostUsd,
  preferWordCheck,
  slideAlreadyPainted,
  slidePaintPrompt,
  styleAxis,
  wordCheckNeedsRepaint,
  wordCheckRepaintHint,
  type ReadingSlide,
  type StyleWordCheckResult,
} from '@/lib/brand/style-generation-plan'
import {
  findRunningStyleGeneration,
  findUnsavedReadyStyleGeneration,
  insertPlannedVariation,
  latestVariation,
  listStyleVariations,
  readStyleGeneration,
  requeueUnchargedVariation,
  savePaintState,
  saveStyleGeneration,
  touchStyleRound,
  type StyleGenerationRow,
} from '@/lib/brand/style-generation-store'
import {
  createReferenceSet,
  findReferenceSetByPostUrl,
  loadReferenceSet,
  normaliseSetName,
  ReferenceSetError,
  selectReferenceSetAsStyle,
  setReferenceSetItemRole,
} from '@/lib/brand/reference-sets'
import { StyleGenerationError, updateStyleVariation, type BrandStyleSpec } from '@/lib/brand/style-generations'
import type { VariationRowForView } from '@/lib/brand/style-generation-contract'
import { STYLE_SET_CHARGE_INDETERMINATE_KIND, finishStyleSetCharge, styleSetDedupeKey } from '@/lib/usage/style-set-billing'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { styleRedoHoldCents } from '@/lib/usage/prices'
import {
  trendFormatById,
  trendFormatForLetter,
  trendReadingLayout,
  trendWireframeIndex,
  trendWireframeSvg,
} from '@/lib/brand/style-trend-library'
import type { WorkspaceChargeResult } from '@/lib/usage/workspace-billing'
import { loadRoundFonts } from '@/lib/brand/style-round-fonts'
import { brandLayoutOf, exampleColoursOf, exampleFontsOf } from '@/lib/brand/style-round-sources'
import { analyseReferenceSlide, type ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { checkGraphicWords } from '@/lib/content/graphic-word-check'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { DEFAULT_BRAND_COLORS, type BrandColors } from '@/types/brand-kit'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { colorContrastRatio } from '@/lib/brand/brand-color-overrides'
import { resolveCarouselTheme } from '@/lib/content/carousel-theme'
import type { CarouselRenderTheme } from '@/lib/content/carousel-render-contract'

export class StyleRoundRefusal extends Error {
  constructor(
    message: string,
    /** 502: an outside read (an Instagram post, ENG-1760) failed; nothing was charged. */
    readonly status: 400 | 403 | 404 | 409 | 429 | 502,
    /** Extra fields for the JSON body, e.g. the running round a 409 points at. */
    readonly detail: Record<string, string> = {},
  ) {
    super(message)
    this.name = 'StyleRoundRefusal'
  }
}

export const ALREADY_RUNNING = 'A style round is already running for this brand.'
/** ENG-1553 — the round's person lost access (no longer staff, or no longer the brand's paying owner). */
const ACTOR_LOST_ACCESS = 'The person who started this round can no longer make style sets for this brand, so it was stopped.'
const ACTOR_LOST_ACCESS_SET = 'The person who started this round can no longer make style sets for this brand, so this set stopped midway.'

export function alreadyRunning(roundId: string): StyleRoundRefusal {
  return new StyleRoundRefusal(ALREADY_RUNNING, 409, { roundId })
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '23505'
}

export interface StyleGenerationJob {
  generationId: string
  workspaceId: string
  actorUserId: string
}

const NO_COPY = 'This brand has no approved piece to preview. Approve a piece first. The generator does not write news.'
const PLAN_SYSTEM = `You describe the look of one carousel style: colour, type, and layout only.
Return JSON {"mood":"","name":"","description":""}.
Do not write a headline, a fact, a name from the news, or a call to action.
mood is at most 80 characters. name is at most 40. description is one sentence.`

function refusal(error: unknown): StyleRoundRefusal | null {
  if (error instanceof StyleRoundRefusal) return error
  if (error instanceof StyleGenerationError) return new StyleRoundRefusal(error.message, error.status)
  if (error instanceof ReferenceSetError) return new StyleRoundRefusal(error.message, error.status)
  return null
}

export function asRoundRefusal(error: unknown): StyleRoundRefusal | null {
  return refusal(error)
}

async function loadRound(service: SupabaseClient, job: StyleGenerationJob): Promise<StyleGenerationRow> {
  // ENG-2419 — before the read: waits out a removal of this round's unsaved letters, or keeps it off.
  await touchStyleRound(service, job.workspaceId, job.generationId)
  const round = await readStyleGeneration(service, job.workspaceId, job.generationId)
  if (!round) throw new StyleRoundRefusal('The round was not found', 404)
  return round
}

async function authorised(service: SupabaseClient, round: StyleGenerationRow, job: StyleGenerationJob): Promise<boolean> {
  return styleActorStillAuthorised(service, round.workspaceId, round.createdBy ?? job.actorUserId)
}

async function writeRound(
  service: SupabaseClient,
  round: StyleGenerationRow,
  inputs: StyleGenerationInputs,
  status: StyleGenerationRow['status'] = round.status,
): Promise<void> {
  await saveStyleGeneration(service, round.workspaceId, round.id, inputs, status)
}

async function failRound(service: SupabaseClient, round: StyleGenerationRow, message: string): Promise<void> {
  const inputs = { ...round.inputs, stage: 'done' as const, error: message }
  await saveStyleGeneration(service, round.workspaceId, round.id, inputs, 'failed')
}

async function downloadBytes(service: SupabaseClient, path: string): Promise<Buffer | null> {
  const { data, error } = await service.storage.from(BRAND_KIT_BUCKET).download(path)
  if (error || !data) return null
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(await data.arrayBuffer())
  return bytes.byteLength > 0 ? bytes : null
}

async function signPath(service: SupabaseClient, path: string): Promise<string | null> {
  if (/^https?:\/\//i.test(path)) return isAllowedImageHost(path) ? path : null
  const { data, error } = await service.storage.from(BRAND_KIT_BUCKET).createSignedUrl(path, 60 * 60)
  if (error || !data?.signedUrl) return null
  return data.signedUrl
}

const DARK_INK = '#111111'
const LIGHT_INK = '#ffffff'

function readableInk(background: string): string {
  return (colorContrastRatio(DARK_INK, background) ?? 0) >= (colorContrastRatio(LIGHT_INK, background) ?? 0) ? DARK_INK : LIGHT_INK
}

function hexColour(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const match = value.trim().match(/^#?([0-9a-fA-F]{6})$/)
  return match ? `#${match[1].toLowerCase()}` : fallback
}

/**
 * ENG-1776 — a round's brand colours are the ones its carousels use: the learned palette (else the
 * legacy `colors`), with hand-set and brand book overrides on top (`resolveCarouselTheme`). Reading
 * `colors` alone gave most brands the built-in blue. Without a theme, the legacy colours as before.
 */
export function roundBrandPalette(
  theme: Pick<CarouselRenderTheme, 'background' | 'foreground' | 'accent' | 'surface'> | null,
  colors: Partial<BrandColors>,
): { palette: { background: string; foreground: string; accent: string }; colours: string[] } {
  const background = hexColour(theme?.background ?? colors.background, DEFAULT_BRAND_COLORS.background)
  const text = hexColour(theme?.foreground ?? colors.text, DEFAULT_BRAND_COLORS.text)
  const palette = {
    background,
    // A one-colour palette, or a hand-set page in the text's colour, would paint words the page can
    // swallow: the text then goes to whichever of ink and white reads on that page.
    foreground: (colorContrastRatio(text, background) ?? 0) >= 3 ? text : readableInk(background),
    accent: hexColour(theme?.accent ?? colors.accent, DEFAULT_BRAND_COLORS.accent),
  }
  const fourth = hexColour(theme ? theme.surface : colors.primary, DEFAULT_BRAND_COLORS.primary)
  return { palette, colours: [...new Set([palette.background, palette.foreground, palette.accent, fourth])] }
}

async function loadBrand(service: SupabaseClient, round: StyleGenerationRow): Promise<NonNullable<StyleGenerationInputs['brand']>> {
  const { data, error } = await service
    .from('brand_kits')
    .select('colors, visual_identity, logo_placement')
    .eq('id', round.brandKitId)
    .eq('client_workspace_id', round.workspaceId)
    .maybeSingle()
  if (error || !data) throw new StyleRoundRefusal('The brand kit was not found', 404)
  const kit = data as { colors?: Partial<BrandColors> | null; visual_identity?: Record<string, unknown> | null; logo_placement?: unknown }
  // A style round reads no editorial guideline, so it must not raise the "generated without it" alert.
  const brandIdentity = await loadBrandIdentity(round.workspaceId, service, { suppressGuidelineApprovalAlert: true }).catch(() => null)
  // An identity that could not be read comes back empty (no brand kit): the legacy colours then, not
  // the house theme.
  const theme = brandIdentity?.hasBrandKit ? resolveCarouselTheme(brandIdentity) : null
  const { palette, colours } = roundBrandPalette(theme, kit.colors ?? {})
  const identity = kit.visual_identity ?? {}
  const look = [identity.mood, identity.typography, identity.photography_style]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .slice(0, 400)
  const fonts = await loadRoundFonts(service, {
    brandKitId: round.brandKitId,
    workspaceId: round.workspaceId,
    typography: typeof identity.typography === 'string' ? identity.typography : null,
  })
  if (!fonts) throw new StyleRoundRefusal('This brand has no fonts yet, so a set cannot be planned.', 400)
  const { heading, body } = fonts
  const { data: logo } = await service
    .from('brand_kit_assets')
    .select('storage_path')
    .eq('client_workspace_id', round.workspaceId)
    .eq('kind', 'logo')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return {
    colours,
    headingFont: heading.family_name,
    bodyFont: body.family_name,
    headingCatalogId: heading.id,
    bodyCatalogId: body.id,
    lookInWords: look || 'The brand\'s own colours and type.',
    palette,
    logoPath: (logo as { storage_path?: string } | null)?.storage_path ?? null,
    logoPlacement: kit.logo_placement ?? null,
  }
}

async function loadStory(service: SupabaseClient, workspaceId: string): Promise<StyleGenerationInputs['story']> {
  const { data, error } = await service
    .from('content_outputs')
    .select('id, carousel_copy, hero_image, content, generated_image_urls, reviewed_at')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .in('review_status', ['approved', 'published'])
    .order('reviewed_at', { ascending: false, nullsFirst: false })
    .limit(8)
  if (error) throw new Error(`style generations: could not read an approved piece: ${error.message}`)
  // A link outside the hosts the painter may fetch is no photo: signPath would drop it.
  return pickPreviewStory((data ?? []) as Array<Parameters<typeof approvedPreviewFromPiece>[0]>, (photo) => !/^https?:\/\//i.test(photo) || isAllowedImageHost(photo))
}

async function loadReference(service: SupabaseClient, round: StyleGenerationRow): Promise<{ name: string; origin: string; slides: Array<{ assetId: string; path: string }> }> {
  const source = round.inputs.source
  let assetIds: string[] = []
  let name = 'Example'
  let origin = 'upload'
  if (source.referenceSetId) {
    const set = await loadReferenceSet(service, round.workspaceId, source.referenceSetId)
    if (!set) throw new StyleRoundRefusal('That style set was not found', 404)
    assetIds = set.items.map((item) => item.assetId)
    name = set.name
    origin = set.origin
  } else if (source.instagramPostUrl) {
    const set = await findReferenceSetByPostUrl(service, round.workspaceId, source.instagramPostUrl)
    if (!set) throw new StyleRoundRefusal('Save that Instagram post as a style set first, then start from that set.', 404)
    assetIds = set.items.map((item) => item.assetId)
    name = set.name
    origin = set.origin
  } else {
    assetIds = source.assetIds ?? []
  }
  if (assetIds.length === 0) throw new StyleRoundRefusal('Choose an example with at least one slide.', 400)
  const { data, error } = await service
    .from('brand_kit_assets')
    .select('id, storage_path')
    .eq('client_workspace_id', round.workspaceId)
    .in('id', assetIds)
  if (error) throw new Error(`style generations: could not read the example: ${error.message}`)
  const byId = new Map(((data ?? []) as Array<{ id: string; storage_path: string }>).map((row) => [row.id, row.storage_path]))
  const slides = assetIds.flatMap((assetId) => {
    const path = byId.get(assetId)
    return path ? [{ assetId, path }] : []
  })
  if (slides.length === 0) throw new StyleRoundRefusal('The example\'s pictures could not be read.', 404)
  return { name, origin, slides }
}

function slideClassOf(analysis: ReferenceSlideAnalysis, index: number, count: number): ReadingSlide['slideClass'] {
  if (analysis.slideClass === 'cover' || analysis.slideClass === 'closing' || analysis.slideClass === 'content') {
    return analysis.slideClass
  }
  if (index === 0) return 'cover'
  if (index === count - 1) return 'closing'
  return 'content'
}

/**
 * ENG-1550 — a trends round has no example to read: each letter's format is drawn as a grey
 * wireframe and stored, and the round is approved straight away (there is nothing to keep or leave out).
 */
async function readTrendRound(service: SupabaseClient, round: StyleGenerationRow): Promise<{ continue: boolean; skipReading?: boolean }> {
  try {
    const [brand, story] = await Promise.all([loadBrand(service, round), loadStory(service, round.workspaceId)])
    if (!story) throw new StyleRoundRefusal(NO_COPY, 400)
    const formatIds = round.inputs.trends?.formatIds ?? []
    if (formatIds.length !== STYLE_LETTERS.length) throw new StyleRoundRefusal('A trends round paints five formats.', 400)
    const size = carouselPaintSize()
    const wireframes: Record<string, string[]> = {}
    for (const [index, letter] of STYLE_LETTERS.entries()) {
      const format = trendFormatById(formatIds[index] ?? '')
      if (!format || format.kind !== 'image_carousel') throw new StyleRoundRefusal('A trend format is not in the library.', 400)
      const paths: string[] = []
      for (const [slideIndex, slide] of format.slides.entries()) {
        const png = await sharp(Buffer.from(trendWireframeSvg(slide, size))).png().toBuffer()
        const path = `${round.workspaceId}/${round.brandKitId}/style-sets/${round.id}/trend/${letter}/${slideIndex}.png`
        const { error } = await service.storage.from(BRAND_KIT_BUCKET).upload(path, png, { contentType: 'image/png', upsert: true })
        if (error) throw new Error(`style generations: could not store a wireframe: ${error.message}`)
        paths.push(path)
      }
      wireframes[letter] = paths
    }
    await writeRound(service, round, {
      ...round.inputs,
      // Straight to painting: there is no reading to show (an empty form with a Paint button would 409).
      stage: 'painting',
      approved: true,
      reference: null,
      brand,
      story,
      layout: [],
      reading: { keep: [], leaveOut: [] },
      readingCostUsd: 0,
      trends: { ...round.inputs.trends!, wireframes },
      error: null,
    })
    return { continue: true, skipReading: true }
  } catch (error) {
    const known = refusal(error)
    await failRound(service, round, known?.message ?? 'The formats could not be prepared.')
    return { continue: false }
  }
}

/**
 * What a finished reading writes. ENG-1766 — a round started with the go-ahead (`paintAfterReading`)
 * is approved as read, with its default ticks, and does not stop for it.
 */
export function readingRecorded(
  inputs: StyleGenerationInputs,
  read: {
    reference: NonNullable<StyleGenerationInputs['reference']>
    brand: NonNullable<StyleGenerationInputs['brand']>
    story: StyleGenerationInputs['story']
    reading: ReturnType<typeof readingFromReference>
    readingCostUsd: number
  },
): { inputs: StyleGenerationInputs; skipReading: boolean } {
  const approvedAsRead = inputs.paintAfterReading === true
  return {
    inputs: {
      ...inputs,
      stage: 'reading',
      ...(approvedAsRead ? { approved: true } : {}),
      reference: read.reference,
      brand: read.brand,
      story: read.story,
      layout: read.reading.layout,
      reading: { keep: read.reading.keep, leaveOut: read.reading.leaveOut },
      readingCostUsd: read.readingCostUsd,
      error: null,
    },
    skipReading: approvedAsRead,
  }
}

export async function readReferenceRound(service: SupabaseClient, job: StyleGenerationJob): Promise<{ continue: boolean; skipReading?: boolean }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) {
    await failRound(service, round, ACTOR_LOST_ACCESS)
    return { continue: false }
  }
  if (round.inputs.mode === 'trends') return readTrendRound(service, round)
  let readingCost = 0
  try {
    const [reference, brand, story] = await Promise.all([
      loadReference(service, round),
      loadBrand(service, round),
      loadStory(service, round.workspaceId),
    ])
    const analysed: ReadingSlide[] = []
    const sample = reference.slides.slice(0, 8)
    for (const [index, slide] of sample.entries()) {
      const buffer = await downloadBytes(service, slide.path)
      if (!buffer) continue
      let analysis: ReferenceSlideAnalysis | null = null
      try {
        analysis = await analyseReferenceSlide({
          buffer,
          position: index + 1,
          visionTimeoutMs: 45_000,
          visionMaxRetries: 0,
          onCompletion: (completion) => {
            if (typeof completion.costUsd === 'number' && completion.costUsd > 0) readingCost += completion.costUsd
          },
        })
      } catch {
        analysis = null
      }
      const parts = (analysis?.components ?? []).map((component) => ({
        role: component.role,
        box: component.box,
        text: component.text,
        color: component.fillColor ?? component.typography?.color,
      }))
      analysed.push({
        position: index + 1,
        slideClass: analysis ? slideClassOf(analysis, index, sample.length) : index === 0 ? 'cover' : 'content',
        parts,
      })
    }
    if (analysed.length === 0) throw new StyleRoundRefusal('The example\'s pictures could not be read.', 404)
    if (!story) throw new StyleRoundRefusal(NO_COPY, 400)
    const read = readingRecorded(round.inputs, {
      reference,
      brand,
      story,
      reading: readingFromReference({ slides: analysed, brandColours: brand.colours }),
      readingCostUsd: readingCost,
    })
    await writeRound(service, round, read.inputs)
    return read.skipReading ? { continue: true, skipReading: true } : { continue: true }
  } catch (error) {
    const known = refusal(error)
    await failRound(service, round, known?.message ?? 'The example could not be read.')
    return { continue: false }
  }
}

export async function markAwaitingReading(service: SupabaseClient, job: StyleGenerationJob): Promise<void> {
  const round = await loadRound(service, job)
  if (round.inputs.stage !== 'reading' || !round.inputs.reading) return
  await writeRound(service, round, { ...round.inputs, stage: 'awaiting_approval' })
}

export async function approveReading(
  service: SupabaseClient,
  job: StyleGenerationJob,
  keep: string[],
  leaveOut: string[],
): Promise<void> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal(STYLE_GENERATOR_OWNER_OR_STAFF, 403)
  if (round.status !== 'running' || round.inputs.stage !== 'awaiting_approval' || !round.inputs.reading) {
    throw new StyleRoundRefusal('This round is not waiting on the reading step.', 409)
  }
  const keepIds = new Set(keep)
  const leaveIds = new Set(leaveOut)
  const inputs: StyleGenerationInputs = {
    ...round.inputs,
    approved: true,
    reading: {
      keep: round.inputs.reading.keep.map((item) => ({ ...item, checked: keepIds.has(item.id) })),
      leaveOut: round.inputs.reading.leaveOut.map((item) => ({ ...item, checked: leaveIds.has(item.id) })),
    },
  }
  await writeRound(service, round, inputs)
}

export async function prepareVariationPlans(service: SupabaseClient, job: StyleGenerationJob): Promise<{ ok: boolean }> {
  const round = await loadRound(service, job)
  // Cancelled or closed while the job woke: nothing may be painted or charged.
  if (round.status !== 'running') return { ok: false }
  if (!round.inputs.approved || !round.inputs.brand || !round.inputs.story || !round.inputs.reading) {
    await failRound(service, round, 'The reading was not approved, so nothing was painted.')
    return { ok: false }
  }
  if (!(await authorised(service, round, job))) {
    await failRound(service, round, ACTOR_LOST_ACCESS)
    return { ok: false }
  }
  try {
  const painting: StyleGenerationInputs = { ...round.inputs, stage: 'painting', error: null }
  await writeRound(service, round, painting)
  const costs: number[] = []
  const attribution: CostAttribution = { workspaceId: round.workspaceId, onCost: (usd) => { costs.push(usd) } }
  // The example as the painter will see it: page colours measured, words blanked, pictures blurred.
  const greyByPath: Record<string, string> = {}
  const maskedByPath: Record<string, string> = {}
  const exampleBackgrounds: string[] = []
  const exampleSolid: boolean[] = []
  let exampleCover: Buffer | null = null
  for (const [index, slide] of (painting.reference?.slides ?? []).entries()) {
    const bytes = await downloadBytes(service, slide.path)
    if (!bytes) continue
    if (index === 0) exampleCover = bytes
    const page = await measureExamplePage(bytes)
    exampleBackgrounds.push(page.background)
    exampleSolid.push(page.solid)
    const parts = painting.layout?.find((entry) => entry.position === index + 1)?.parts ?? []
    const masked = await blankExamplePng(bytes, parts, page.background)
    const base = `${round.workspaceId}/${round.brandKitId}/style-sets/${round.id}`
    const maskedPath = `${base}/masked/${index}.png`
    const stored = await service.storage.from(BRAND_KIT_BUCKET).upload(maskedPath, masked, { contentType: 'image/png', upsert: true })
    if (!stored.error) maskedByPath[slide.path] = maskedPath
    const greyPath = `${base}/grey/${index}.png`
    const { error } = await service.storage.from(BRAND_KIT_BUCKET).upload(greyPath, await greyReferencePng(masked), { contentType: 'image/png', upsert: true })
    if (!error) greyByPath[slide.path] = greyPath
  }
  const exampleLook = describeExample({ backgrounds: exampleBackgrounds, solid: exampleSolid })
  const referenceMood = exampleBackgrounds.length > 0 ? exampleLook : painting.layout?.[0] ? 'the example\'s arrangement' : 'the example'
  // ENG-1760 — the full spread: the example's colours and nearest faces for A and B, the brand's
  // usual layout for D and E. Each is best effort: without it those sets stay on the brand's.
  const exampleCoverLayout = painting.layout?.find((slide) => slide.slideClass === 'cover') ?? painting.layout?.[0]
  const sources = painting.mode === 'trends' || !exampleCover ? null : await Promise.all([
    exampleColoursOf(exampleCover, exampleCoverLayout).catch(() => null),
    exampleFontsOf(service, { png: exampleCover, workspaceId: round.workspaceId, brandKitId: round.brandKitId, attribution }).catch(() => null),
    brandLayoutOf(service, {
      workspaceId: round.workspaceId,
      brandKitId: round.brandKitId,
      roundId: round.id,
      exampleAssetIds: (painting.reference?.slides ?? []).map((slide) => slide.assetId).filter((id): id is string => Boolean(id)),
      brandColours: painting.brand!.colours,
      onCost: (usd) => { costs.push(usd) },
    }).catch(() => null),
  ])
  const [exampleColours, exampleFonts, brandLayout] = sources ?? [null, null, null]
  const plans = painting.mode === 'trends' ? STYLE_LETTERS.map((letter) => {
    // ENG-1550 — the format is the plan: its layout, its name, the brand's whole look.
    const format = trendFormatForLetter(painting.trends?.formatIds, letter)
    if (!format) throw new StyleRoundRefusal('A trend format is not in the library.', 400)
    return buildVariationPlan({
      letter,
      approvedLines: painting.story!.lines,
      referenceMood: format.description,
      brand: painting.brand!,
      layout: trendReadingLayout(format),
      trend: { name: format.name, description: format.description },
    })
  }) : await Promise.all(STYLE_LETTERS.map(async (letter) => {
    let reply: { mood?: string; name?: string; description?: string } = {}
    try {
      const raw = await callOpenRouter(PLAN_SYSTEM, [
        describeLook(letter, referenceMood, painting.brand!.lookInWords),
        `Brand colours: ${painting.brand!.colours.join(', ')}.`,
        'The preview copy is already chosen. Do not write any of it.',
      ].join('\n'), {
        temperature: 0.4,
        maxTokens: 300,
        model: GEMINI_FLASH_LATEST_MODEL,
        responseFormat: { type: 'json_object' },
        tag: `style-set.plan.${letter}`,
        attribution,
      })
      reply = JSON.parse(raw) as typeof reply
    } catch {
      reply = {}
    }
    return buildVariationPlan({
      letter,
      approvedLines: painting.story!.lines,
      referenceMood,
      brand: painting.brand!,
      layout: painting.layout ?? [],
      modelReply: reply,
      brandLayout: brandLayout?.layout,
      exampleFonts: exampleFonts ? { headingCatalogId: exampleFonts.heading?.catalogId ?? null, bodyCatalogId: exampleFonts.body?.catalogId ?? null } : null,
      exampleBackgrounds,
      exampleSolid,
      exampleColours,
    })
  }))
  for (const plan of plans) {
    const slides = plan.spec.roles.map((role, index) => ({
      role: role.role,
      label: role.role === 'cover' ? 'Cover' : role.role === 'end' ? 'End' : `Middle ${index}`,
      path: `${round.workspaceId}/${round.brandKitId}/style-sets/${round.id}/${plan.letter}/v1/${index}.png`,
      ready: false,
    }))
    const paint: StylePaintState = {
      status: 'queued',
      name: plan.name,
      description: plan.description,
      done: 0,
      total: slides.length,
      slides,
    }
    await insertPlannedVariation(service, round.workspaceId, round.id, {
      letter: plan.letter,
      version: 1,
      spec: plan.spec,
      previewPaths: slides.map((slide) => ({ path: slide.path, label: slide.label })),
    }, paint)
  }
  const latest = await loadRound(service, job)
  await writeRound(service, latest, {
    ...latest.inputs,
    stage: 'painting',
    planningCostUsd: costs.reduce((sum, cost) => sum + cost, 0),
    greyByPath,
    maskedByPath,
    exampleBackgrounds,
    exampleSolid,
    exampleLook,
    ...(exampleColours ? { exampleColours } : {}),
    ...(exampleFonts ? { exampleFonts } : {}),
    ...(brandLayout ? { brandLayout: brandLayout.layout, brandRefPaths: brandLayout.refPaths, brandKeep: brandLayout.keep } : {}),
  })
  return { ok: true }
  } catch (error) {
    const known = refusal(error)
    await failRound(service, round, known?.message ?? 'The five sets could not be planned, so nothing was painted.')
    return { ok: false }
  }
}

async function storePaintedPng(
  service: SupabaseClient,
  round: StyleGenerationRow,
  path: string,
  png: Buffer,
  attempt = 1,
): Promise<string> {
  const { error: uploadError } = await service.storage.from(BRAND_KIT_BUCKET).upload(path, png, { contentType: 'image/png', upsert: true })
  if (uploadError) throw new Error(`style generations: could not store a slide: ${uploadError.message}`)
  const sha1 = createHash('sha1').update(png).digest('hex')
  const meta = await sharp(png).metadata()
  const inserted = await service.from('brand_kit_assets').insert({
    brand_kit_id: round.brandKitId,
    client_workspace_id: round.workspaceId,
    ingest_run_id: null,
    storage_path: path,
    source_url: null,
    kind: 'image',
    sha1,
    width: meta.width ?? null,
    height: meta.height ?? null,
    is_usable: true,
  }).select('id').maybeSingle()
  if (!inserted.error && inserted.data) return (inserted.data as { id: string }).id
  if ((inserted.error as { code?: string } | null)?.code !== '23505') {
    throw new Error(`style generations: could not store a slide: ${inserted.error?.message ?? 'no row'}`)
  }
  const existing = await service.from('brand_kit_assets').select('id, storage_path').eq('brand_kit_id', round.brandKitId).eq('sha1', sha1).maybeSingle()
  if (existing.error || !existing.data) throw new Error('style generations: could not store a slide')
  const found = existing.data as { id: string; storage_path: string | null }
  // ENG-2419 — a slide of another round with these bytes may be being removed (30 days unsaved) right now.
  if (await claimDedupedStylePicture(service, { id: found.id, storagePath: found.storage_path }, round.id)) return found.id
  // It was: the bytes are free again, so this slide gets its own row (once; a second loss is an error).
  if (attempt > 1) throw new Error('style generations: could not store a slide')
  return storePaintedPng(service, round, path, png, attempt + 1)
}

async function wordCheck(png: Buffer, line: string, allowed: string[], tally: StylePaintCostTally): Promise<StyleWordCheckResult> {
  const empty: StyleWordCheckResult = { words: 'unread', unplanned: [], misspelled: [], missing: [], repeated: [] }
  const call = tally.side()
  try {
    const verdict = await checkGraphicWords(png, { expected: [line], allowed, wordless: false, attribution: call.attribution })
    if (verdict.status === 'unavailable') return empty
    call.require()
    if (verdict.status === 'match') return { words: 'pass', unplanned: [], misspelled: [], missing: [], repeated: [] }
    // A planned line painted twice is a fault, but its words are planned: it is not "Words we didn't plan".
    return {
      words: 'flagged',
      unplanned: verdict.unexpectedText,
      misspelled: verdict.misspelled,
      missing: verdict.missing,
      repeated: verdict.repeated ?? [],
    }
  } catch {
    return empty
  }
}

/** A pixel check that cannot read the slide gives no warning; it never decides the set. */
async function logoAreaOrNothing(png: Buffer, box: Parameters<typeof checkLogoArea>[1]): Promise<StyleSlideCheck['logoArea']> {
  try {
    return await checkLogoArea(png, box)
  } catch (error) {
    console.error('[style-generation] logo area check failed', { error: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}

/**
 * Step routes run for 800 s (`maxDuration: 'max'`). A paint is only started with its full window
 * left plus room to check and store it; otherwise the step throws and its next attempt carries on
 * from the stored slides. The one repaint is skipped once the step is past REPAINT_UNTIL_MS.
 */
const STEP_BUDGET_MS = 740_000
const PAINT_BUDGET_MS = GRAPHIC_MODEL_SELECTED_CEILING_MS[DEFAULT_GPT_IMAGE_MODEL] + FALLBACK_RUNG_RESERVE_MS
const AFTER_PAINT_MS = 45_000
const REPAINT_UNTIL_MS = 450_000

/**
 * A set that stops before (or between) paints. When its hold is already placed, an earlier attempt
 * may have painted: the charge finishes as unknown (kept, ops told), never as "nothing was charged".
 */
async function stopSetBeforePaint(
  service: SupabaseClient,
  round: StyleGenerationRow,
  variation: Awaited<ReturnType<typeof listStyleVariations>>[number],
  letter: StyleLetter,
  paint: StylePaintState,
  why: { uncharged: string; held: string },
): Promise<void> {
  const held = variation.charge?.result
  if (variation.charge_status === 'held') {
    if (held?.status === 'ok') {
      await finishStyleSetCharge(service, {
        charge: held as Extract<WorkspaceChargeResult, { status: 'ok' }>,
        variationId: variation.id,
        letter,
        version: variation.version,
        result: 'unknown',
      }).catch(() => undefined)
    } else {
      // Held with no recorded result: nothing to finish here, so a person has to look.
      await reportOpsAlert(service, {
        kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
        dedupeKey: styleSetDedupeKey(variation.id),
        message: `Style set ${letter} version ${variation.version} stopped while its hold was placed. Check the client's usage.`,
        context: { variationId: variation.id, generationId: round.id, chargeStatus: 'held' },
      }).catch(() => undefined)
    }
    await savePaintState(service, round.workspaceId, variation.id, { ...paint, status: 'failed', error: why.held })
    return
  }
  await savePaintState(service, round.workspaceId, variation.id, { ...paint, status: 'failed', error: why.uncharged })
}

/** ENG-1545 — room left for the after-paint "did anything else change" look at one slide. */
const UNASKED_CHECK_MS = 30_000

/**
 * ENG-1740 — measured 28 Oct, 3 runs each, on the stored Before and After: words recoloured to read on
 * a new page colour were listed 6 of 6 times before the third line and 0 of 6 after; the white plate
 * our logo gets on a dark page was listed 3 of 3, then 0 of 3. A swapped photo, an added badge and a
 * second logo were still listed 9 of 9. At 400 tokens about half the replies were cut short. The
 * logo line goes only where a logo file was laid: without one, a painted logo is the painter's.
 */
const unaskedSystem = (logoLaid: boolean) => [
  'You compare two versions of one Instagram carousel slide: Before and After.',
  'The editor asked for one change. List the visible changes in After that the request did not ask for.',
  'Words given a new colour so they still read clearly on a colour the request changed are part of the request: do not list them.',
  ...(logoLaid ? ['The brand logo in its corner is laid on afterwards: ignore that logo and any plate or box behind it. A second logo anywhere else is a change.'] : []),
  'Ignore tiny rendering differences: noise, slight sharpness, compression, a few pixels of shift.',
  'Reply as JSON: {"unasked":["…"]}, at most 5 items of at most 80 characters, and an empty list when nothing else changed.',
].join('\n')

/** ENG-1732 — room left for the after-paint "can every word still be read" look at one slide, and (ENG-1754) finding a flagged line to measure it. */
const READABLE_CHECK_MS = 50_000

/**
 * ENG-1732 — measured 27 Oct on the production navy-page refine, a synthetic low-contrast page and
 * two staging refines, logo rectangle blurred as it is here: Gemini Flash listed the unreadable
 * lines 12/12 and one line on 1 of 12 readable slides; Sonnet 4.5 listed readable headlines 6/6.
 * At 400 tokens the replies came back cut short (`[""]`), so this look gets more room.
 */
const READABLE_SYSTEM = [
  'You check whether the words on an edited Instagram carousel slide can still be read.',
  'You see two versions of one slide: Before and After. The editor asked for one change.',
  'List the words in After that a reader would struggle to read on a phone because their colour is too close to the colour behind them.',
  'Only list words that are harder to read in After than in Before. Ignore words that read clearly, even when their colour changed.',
  'Reply as JSON: {"hardToRead":["…"]}, each item the words as they appear on the slide, at most 5 items, and an empty list when every word reads clearly.',
].join('\n')

/** One look at Before and After for the list under `key`. Null when it could not be taken: it never fails the set. */
async function lookAtEdit(
  look: { system: string; key: 'unasked' | 'hardToRead'; tag: string; maxTokens: number },
  before: Buffer,
  after: Buffer,
  change: string,
  tally: StylePaintCostTally,
): Promise<string[] | null> {
  const call = tally.side()
  try {
    const jpeg = async (bytes: Buffer) => (await sharp(bytes).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer()).toString('base64')
    const completion = await callOpenRouterVisionWithFinishReason(
      look.system,
      [
        { base64: await jpeg(before), mimeType: 'image/jpeg', label: 'Before' },
        { base64: await jpeg(after), mimeType: 'image/jpeg', label: 'After' },
      ],
      `Requested change: ${change}`,
      {
        model: GEMINI_FLASH_MODEL,
        temperature: 0,
        maxTokens: look.maxTokens,
        timeout: 25_000,
        responseFormat: { type: 'json_object' },
        tag: look.tag,
        attribution: call.attribution,
      },
    )
    call.require()
    const reply = parseAIResponse<Record<string, unknown>>(completion.content)
    const items = reply?.[look.key]
    if (!Array.isArray(items)) return null
    return items
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, 5)
  } catch (error) {
    console.error('[style-generation] refine check failed', { tag: look.tag, error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

/** Changes the edit made that no note asked for. */
function unaskedChanges(before: Buffer, after: Buffer, change: string, tally: StylePaintCostTally, logoLaid: boolean): Promise<string[] | null> {
  return lookAtEdit({ system: unaskedSystem(logoLaid), key: 'unasked', tag: 'style-set.refine-check', maxTokens: 1500 }, before, after, change, tally)
}

/**
 * ENG-1732 — words the edit left hard to read on their ground. Both pictures without the logo file.
 * ENG-1754 — a flagged line whose words measure readable in pixels is dropped (the look alone
 * flagged readable lines on 10 of 22 readable test slides, and none after the measure).
 */
async function wordsHardToRead(before: Buffer, after: Buffer, change: string, tally: StylePaintCostTally): Promise<string[] | null> {
  const flagged = await lookAtEdit({ system: READABLE_SYSTEM, key: 'hardToRead', tag: 'style-set.refine-readable', maxTokens: 1500 }, before, after, change, tally)
  if (!flagged || flagged.length === 0) return flagged
  const call = tally.side()
  return linesStillHardToRead(after, flagged, { attribution: call.attribution, onAnswered: call.require })
}

/**
 * ENG-1545 — paints a version made from notes, inside `paintOneVariation`'s charge. The notes are
 * planned once (one change per slide, kept on the paint state so a step re-run paints to the same
 * plan). A slide with no change keeps the earlier version's file and asset; an edited slide is
 * painted from the earlier slide (its logo blurred out) and gets the logo file laid again. Nothing to
 * change, or notes the planner could not read, is a definite failure before any image is painted:
 * the hold is returned.
 */
async function paintRefinedSlides(ctx: {
  service: SupabaseClient
  round: StyleGenerationRow
  variationId: string
  version: number
  letter: StyleLetter
  spec: BrandStyleSpec
  plan: ReturnType<typeof buildVariationPlan>
  paintState: StylePaintState
  allowed: string[]
  logoBytes: Buffer | null
  startedAt: number
  lostSpend: boolean
  onSent: () => void
  onBytes: () => void
}): Promise<{ outcome: 'painted' | 'failed' | 'unknown'; costUsd?: number; costComplete?: boolean }> {
  const { service, round, variationId, letter, spec, plan } = ctx
  const roomFor = (ms: number) => Date.now() - ctx.startedAt + ms <= STEP_BUDGET_MS
  const refine = spec.refine!
  let paintState = ctx.paintState
  // An earlier attempt that painted (or was killed painting) makes any stop unknown, never a refund.
  const spent = ctx.lostSpend || paintState.slides.some((slide) => slideAlreadyPainted(slide) && slide.reused !== true)
  const stop = async (error: string) => {
    await savePaintState(service, round.workspaceId, variationId, { ...paintState, error })
    return { outcome: spent ? 'unknown' as const : 'failed' as const }
  }
  const rows = await listStyleVariations(service, round.id)
  const fromRow = rows.find((row) => row.letter === letter && row.version === refine.fromVersion)
  const from = stylePaintStateSchema.safeParse(fromRow?.paint_state)
  if (!from.success || from.data.status !== 'ready') return stop('The version these notes are on could not be read. Nothing was charged.')
  const lineFor = (index: number) => plan.lines[index] ?? plan.lines[0] ?? ''
  let refined = paintState.refine
  if (!refined) {
    const tally = createStylePaintCostTally(round.workspaceId)
    const call = tally.side()
    let planned: ReturnType<typeof parseRefinePlan>
    try {
      const raw = await callOpenRouter(REFINE_PLAN_SYSTEM, refinePlanUserPrompt({
        slides: from.data.slides.map((slide, index) => ({ label: slide.label, line: lineFor(index) })),
        notes: refine.notes,
      }), {
        temperature: 0.2,
        maxTokens: 800,
        model: GEMINI_FLASH_LATEST_MODEL,
        responseFormat: { type: 'json_object' },
        tag: `style-set.refine.${letter}`,
        attribution: call.attribution,
      })
      call.require()
      planned = parseRefinePlan(raw, from.data.slides.length)
    } catch (error) {
      console.error('[style-generation] refine plan failed', { letter, error: error instanceof Error ? error.message : String(error) })
      return stop('The notes could not be turned into changes. Nothing was charged; try again.')
    }
    refined = { ...planned, costUsd: tally.totalUsd(), costComplete: tally.complete() }
    // Not kept: a retry of this version must plan again, not paint an identical copy.
    if (refined.instructions.every((change) => change === null)) {
      return stop(`Nothing to repaint. ${refined.whatChanged} Nothing was charged.`)
    }
    paintState = { ...paintState, refine: refined }
    await savePaintState(service, round.workspaceId, variationId, paintState)
  }
  const slides = paintState.slides.map((slide) => ({ ...slide }))
  const state = (pendingSlide: number | null): StylePaintState => ({
    ...paintState,
    status: 'painting',
    done: slides.filter((item) => item.ready).length,
    slides,
    pendingSlide,
  })
  for (const [index, slide] of slides.entries()) {
    if (slideAlreadyPainted(slide)) continue
    const source = from.data.slides[index]
    if (!source || !slideAlreadyPainted(source)) throw new Error('the version these notes are on is missing a slide')
    const change = refined.instructions[index] ?? null
    if (!change) {
      // Kept as it was: the same file and asset, no paint and no charge for it.
      slides[index] = {
        ...slide,
        path: source.path,
        ready: true,
        assetId: source.assetId ?? null,
        checks: source.checks ? { ...source.checks, unasked: [] } : null,
        costUsd: 0,
        costComplete: true,
        reused: true,
      }
      await savePaintState(service, round.workspaceId, variationId, state(null))
      continue
    }
    if (!roomFor(PAINT_BUDGET_MS + AFTER_PAINT_MS)) throw new StylePaintNeedsAnotherAttempt()
    const sourceBytes = await downloadBytes(service, source.path)
    if (!sourceBytes) throw new Error('a slide of the version these notes are on could not be read')
    // The laid logo is blurred out of the picture the painter edits, or it paints a second one.
    const refPath = slide.path.replace(/\/[^/]+$/, `/ref-${index}.png`)
    const blanked = await blankExamplePng(sourceBytes, [{ role: 'media', box: plan.logoBox }], spec.palette.background)
    const { error: refError } = await service.storage.from(BRAND_KIT_BUCKET).upload(refPath, blanked, { contentType: 'image/png', upsert: true })
    if (refError) throw new Error(`style generations: could not store the slide to edit: ${refError.message}`)
    const refUrl = await signPath(service, refPath)
    if (!refUrl) throw new Error('style generations: could not sign the slide to edit')
    const line = lineFor(index)
    const prompt = refineSlidePrompt({ change, plannedLine: line, logoBox: plan.logoBox })
    const tally = createStylePaintCostTally(round.workspaceId)
    const paintOnce = async (extra: string) => {
      ctx.onSent()
      const call = tally.paint()
      const image = await generateGraphicImage({
        model: DEFAULT_GPT_IMAGE_MODEL,
        fallbackModels: ['seedream-pro'],
        aspectRatio: carouselPaintSize().aspectRatio,
        seedreamSize: seedreamStylePaintSize().seedreamSize,
        prompt: extra ? `${prompt}\n${extra}` : prompt,
        referenceImageUrls: [refUrl],
        // 'content', not 'layout': a layout reference has its faces mosaiced, and this is the picture.
        referenceLabels: ['content'],
        quality: 'medium',
        usageTag: `style-set.${round.id}.${letter}.v${ctx.version}.${index}`,
        attribution: call.attribution,
        referenceAttribution: tally.side().attribution,
        budgetMs: PAINT_BUDGET_MS,
      })
      ctx.onBytes()
      if (rungsMayHavePainted(image.fellBackFrom ?? [])) call.unaccounted()
      return fitPaintedToCarousel(image.bytes)
    }
    await savePaintState(service, round.workspaceId, variationId, state(index))
    let png = await paintOnce('')
    let words = await wordCheck(png, line, ctx.allowed, tally)
    if (wordCheckNeedsRepaint(words) && Date.now() - ctx.startedAt < REPAINT_UNTIL_MS && roomFor(PAINT_BUDGET_MS + AFTER_PAINT_MS)) {
      try {
        const retry = await paintOnce(wordCheckRepaintHint(words))
        const retryWords = await wordCheck(retry, line, ctx.allowed, tally)
        if (preferWordCheck(retryWords, words)) {
          png = retry
          words = retryWords
        }
      } catch (error) {
        console.error('[style-generation] refine word-check redraw failed', { letter, index, error: error instanceof Error ? error.message : String(error) })
      }
    }
    let logoArea = await logoAreaOrNothing(png, plan.logoBox)
    // ENG-1545 — words still in the logo rectangle (staging, 27 Oct: "move the headline clear of the
    // logo" moved it only partway): one repaint naming the rectangle. Kept only when the rectangle is
    // clear and its words were read and are no worse.
    if (logoArea === 'flagged' && Date.now() - ctx.startedAt < REPAINT_UNTIL_MS && roomFor(PAINT_BUDGET_MS + AFTER_PAINT_MS)) {
      try {
        const retry = await paintOnce(logoAreaRepaintHint(plan.logoBox))
        if (await logoAreaOrNothing(retry, plan.logoBox) === 'pass') {
          const retryWords = await wordCheck(retry, line, ctx.allowed, tally)
          if (retryWords.words !== 'unread' && !preferWordCheck(words, retryWords)) {
            png = retry
            words = retryWords
            logoArea = 'pass'
          }
        }
      } catch (error) {
        console.error('[style-generation] refine logo-area redraw failed', { letter, index, error: error instanceof Error ? error.message : String(error) })
      }
    }
    // ENG-1732 — a new ground can swallow words the note never mentioned (production, 27 Oct: a navy
    // page left a navy accent line, and every check passed). One repaint, kept only when fewer lines
    // are hard to read and its words and logo rectangle are no worse. A page-colour note edits every
    // slide, so while another edited slide waits the repaint must leave this attempt room to paint it:
    // the step's retries count on an attempt storing two slides.
    let hardToRead = roomFor(READABLE_CHECK_MS) ? await wordsHardToRead(blanked, png, change, tally) : null
    const editWaits = slides.some((other, later) => later > index && !slideAlreadyPainted(other) && Boolean(refined.instructions[later]))
    const repaintRoom = PAINT_BUDGET_MS + AFTER_PAINT_MS + READABLE_CHECK_MS + (editWaits ? PAINT_BUDGET_MS + AFTER_PAINT_MS : 0)
    if (hardToRead && hardToRead.length > 0 && Date.now() - ctx.startedAt < REPAINT_UNTIL_MS && roomFor(repaintRoom)) {
      try {
        const retry = await paintOnce(readableRepaintHint(hardToRead, line))
        const retryHard = await wordsHardToRead(blanked, retry, change, tally)
        if (retryHard && retryHard.length < hardToRead.length) {
          const retryArea = await logoAreaOrNothing(retry, plan.logoBox)
          const retryWords = await wordCheck(retry, line, ctx.allowed, tally)
          // A look that could not run is no verdict: it never replaces a pass.
          const areaNoWorse = retryArea === 'pass' || retryArea === logoArea
          if (retryWords.words !== 'unread' && !preferWordCheck(words, retryWords) && areaNoWorse) {
            png = retry
            words = retryWords
            logoArea = retryArea
            hardToRead = retryHard
          }
        }
      } catch (error) {
        console.error('[style-generation] refine readability redraw failed', { letter, index, error: error instanceof Error ? error.message : String(error) })
      }
    }
    let logo: StyleSlideCheck['logo'] = 'missing'
    if (ctx.logoBytes) {
      const laid = await layLogoOnPaintedSlide({ painted: png, logo: ctx.logoBytes, placement: ctx.round.inputs.brand?.logoPlacement })
      png = laid.png
      logo = 'laid'
    }
    const zones = spec.roles[index]?.zones.map((zone) => zone.box) ?? []
    const layout = checkPlannedBoxes(zones, plan.logoBox)
    const assetId = await storePaintedPng(service, round, slide.path, png)
    const unasked = roomFor(UNASKED_CHECK_MS) ? await unaskedChanges(sourceBytes, png, change, tally, logo === 'laid') : null
    slides[index] = {
      ...slide,
      ready: true,
      assetId,
      checks: { words: words.words, unplanned: words.unplanned, ...layout, logo, ...(logoArea ? { logoArea } : {}), unasked, hardToRead },
      costUsd: tally.totalUsd(),
      costComplete: index !== paintState.pendingSlide && tally.painted() && tally.complete(),
      reused: false,
    }
    await savePaintState(service, round.workspaceId, variationId, state(null))
  }
  const ownUsd = slides.reduce((sum, slide) => sum + (slide.costUsd ?? 0), 0) + refined.costUsd
  return {
    outcome: 'painted',
    // Its own calls only: the round's reading and planning were settled by the round's sets.
    costUsd: setSettleCostUsd({ sharedUsd: 0, setCount: 1, ownUsd }),
    costComplete: !ctx.lostSpend && slides.every((slide) => slide.costComplete === true) && refined.costComplete,
  }
}

export async function paintOneVariation(service: SupabaseClient, job: StyleGenerationJob, letter: StyleLetter): Promise<void> {
  const startedAt = Date.now()
  const roomFor = (ms: number) => Date.now() - startedAt + ms <= STEP_BUDGET_MS
  const round = await loadRound(service, job)
  const rows = await listStyleVariations(service, round.id)
  const variation = latestVariation(rows, letter)
  const parsed = variation ? stylePaintStateSchema.safeParse(variation.paint_state) : null
  const open = variation && parsed?.success && parsed.data.status !== 'ready' && parsed.data.status !== 'failed'
    ? { variation, paint: parsed.data }
    : null
  if (!(await authorised(service, round, job))) {
    await failRound(service, round, ACTOR_LOST_ACCESS)
    // A re-run (the step retries) can land here with the hold placed and slides painted.
    if (open?.variation.charge_status === 'held') {
      await stopSetBeforePaint(service, round, open.variation, letter, open.paint, {
        uncharged: 'The round was stopped. Nothing was charged.',
        held: `${ACTOR_LOST_ACCESS_SET} The hold was kept because the paint could not be confirmed.`,
      })
    }
    return
  }
  if (!variation || !open) return
  const paintState = open.paint
  if (round.status !== 'running') {
    await stopSetBeforePaint(service, round, variation, letter, paintState, {
      uncharged: 'The round was closed before this set painted. Nothing was charged.',
      held: 'The round was closed while this set was painting. The hold was kept because the paint could not be confirmed.',
    })
    return
  }
  const actor = round.createdBy ?? job.actorUserId
  const spec = variation.spec as BrandStyleSpec | null
  const brand = round.inputs.brand
  const story = round.inputs.story
  if (!spec || !brand || !story) {
    await stopSetBeforePaint(service, round, variation, letter, paintState, {
      uncharged: NO_COPY,
      held: 'This set stopped midway because its story could not be read. The hold was kept because the paint could not be confirmed.',
    })
    return
  }
  const plan = buildVariationPlan({
    letter,
    approvedLines: story.lines,
    referenceMood: 'the example\'s arrangement',
    brand,
    layout: round.inputs.layout ?? [],
  })
  // A slide left pending by an earlier attempt was paid for and never stored: its cost is unknown.
  const lostSpend = paintState.pendingSlide != null
  // An earlier attempt spent with the vendor (a stored slide, or a paint it was killed in): this set
  // is never refunded automatically, whatever the next error looks like.
  const priorSpend = lostSpend || paintState.slides.some((slide) => slideAlreadyPainted(slide) && slide.reused !== true)
  // Read after the charge is finished; a closure write that TypeScript cannot see through.
  const painted: { outcome: 'painted' | 'failed' | 'unknown' } = { outcome: 'failed' }
  const finished = await runChargedPaint(service, {
    workspaceId: round.workspaceId,
    actorUserId: actor,
    generationId: round.id,
    variationId: variation.id,
    letter,
    version: variation.version,
    runOnA47: round.inputs.runOnA47 === true || spec.refine?.runOnA47 === true,
  }, async () => {
    let sawBytes = false
    let sentVendor = priorSpend
    try {
      const logoBytes = brand.logoPath ? await downloadBytes(service, brand.logoPath) : null
      const { data: workspace } = await service.from('client_workspaces').select('name').eq('id', round.workspaceId).maybeSingle()
      const allowed = [typeof (workspace as { name?: string } | null)?.name === 'string' ? (workspace as { name: string }).name : ''].filter(Boolean)
      if (spec.refine) {
        // ENG-1545 — a version from notes edits the version it starts from, slide by slide.
        const refined = await paintRefinedSlides({
          service,
          round,
          variationId: variation.id,
          version: variation.version,
          letter,
          spec,
          plan,
          paintState,
          allowed,
          logoBytes,
          startedAt,
          lostSpend,
          onSent: () => { sentVendor = true },
          onBytes: () => { sawBytes = true },
        })
        painted.outcome = refined.outcome
        return refined
      }
      const layoutRefs = round.inputs.reference?.slides.slice(0, 2) ?? []
      // ENG-1550 — a trends set is shown its format's wireframe and wears the brand's whole look.
      const trend = round.inputs.mode === 'trends' ? trendFormatForLetter(round.inputs.trends?.formatIds, letter) : null
      const lookLetter: StyleLetter = trend ? 'E' : letter
      const grey = styleAxis(lookLetter).greyReference
      const wireframeUrls: string[] = []
      for (const path of trend ? (round.inputs.trends?.wireframes?.[letter] ?? []) : []) {
        const url = await signPath(service, path)
        if (url) wireframeUrls.push(url)
      }
      // Before any paint, so nothing reached the vendor and the hold is returned.
      if (trend && wireframeUrls.length < trend.slides.length) throw new Error('style generations: a format wireframe could not be read')
      // ENG-1550 — a format with several photo boxes is given the story's photos, never asked to invent one.
      const trendPhotos: string[] = []
      for (const path of trend ? (story.photos ?? []).slice(0, 3) : []) {
        const url = await signPath(service, path)
        if (url) trendPhotos.push(url)
      }
      // ENG-1760 — where this set takes its colours, type and layout from.
      const recipe = letterRecipe(lookLetter)
      const brandLaidOut = !trend && recipe.layout === 'brand' && (round.inputs.brandRefPaths?.length ?? 0) > 0
      const referenceUrls: string[] = []
      for (const path of brandLaidOut ? round.inputs.brandRefPaths! : []) {
        const url = await signPath(service, path)
        if (url) referenceUrls.push(url)
      }
      for (const slide of trend || brandLaidOut ? [] : layoutRefs) {
        // The blanked copy when there is one; rounds prepared before ENG-1569 only have the raw example.
        const path = grey ? round.inputs.greyByPath?.[slide.path] : (round.inputs.maskedByPath?.[slide.path] ?? slide.path)
        if (!path) continue
        const url = await signPath(service, path)
        if (url) referenceUrls.push(url)
      }
      const exampleType = recipe.fonts === 'example' ? round.inputs.exampleFonts : null
      const photo = story.photos[0] ? await signPath(service, story.photos[0]) : null
      let coverUrl: string | null = null
      const slides = paintState.slides.map((slide) => ({ ...slide }))
      const state = (pendingSlide: number | null) => ({
        ...paintState,
        status: 'painting' as const,
        done: slides.filter((item) => item.ready).length,
        slides,
        pendingSlide,
      })
      for (const [index, slide] of slides.entries()) {
        if (slideAlreadyPainted(slide)) {
          if (index === 0) coverUrl = coverUrl ?? await signPath(service, slide.path)
          continue
        }
        if (!roomFor(PAINT_BUDGET_MS + AFTER_PAINT_MS)) throw new StylePaintNeedsAnotherAttempt()
        const line = plan.lines[index] ?? plan.lines[0]!
        let refs: string[]
        let labels: string[]
        if (trend) {
          const frameIndex = trendWireframeIndex(trend, index, slides.length)
          const frame = wireframeUrls[frameIndex]!
          const photoBoxes = trend.slides[frameIndex]?.parts.filter((part) => part.role === 'photo' || part.role === 'video').length ?? 0
          const sources = [
            ...(index > 0 && coverUrl ? [{ url: coverUrl, label: 'same series' }] : []),
            { url: frame, label: 'layout' },
            ...trendPhotos.slice(0, Math.min(photoBoxes, 2)).map((url) => ({ url, label: 'content' })),
          ]
          refs = sources.map((source) => source.url)
          labels = sources.map((source) => source.label)
        } else {
          refs = index === 0
            ? [...referenceUrls, ...(photo ? [photo] : [])].slice(0, 4)
            : [...(coverUrl ? [coverUrl] : []), ...referenceUrls.slice(0, 1), ...(photo ? [photo] : [])].slice(0, 4)
          labels = index === 0
            ? refs.map((_, refIndex) => (photo && refIndex === refs.length - 1 ? 'content' : 'layout'))
            : refs.map((_, refIndex) => (refIndex === 0 && coverUrl ? 'same series' : 'layout'))
        }
        const prompt = slidePaintPrompt({
          letter: lookLetter,
          plannedLine: line,
          layoutNotes: trend
            ? [
                trend.paintNote,
                'In the wireframe, grey boxes with a cross mark where the story\'s photos go: put the photos you are given there, sharp. Never paint the cross, the grey, or the bars.',
                trendPhotos.length
                  ? 'Use only the photos you are given. When there are more photo boxes than photos, fill the others with a different crop of a given photo or a solid brand colour. Never invent a news photo.'
                  : 'You are given no photos: fill every photo box with a solid brand colour. Never invent a news photo.',
              ]
            : brandLaidOut ? (round.inputs.brandKeep ?? [])
            : plan.lines.length ? (round.inputs.reading?.keep.filter((item) => item.checked).map((item) => item.text) ?? []) : [],
          referenceMood: trend ? 'a plain grey wireframe' : round.inputs.exampleLook ?? 'the example\'s arrangement',
          brandLook: brand.lookInWords,
          palette: brand.palette,
          colours: paintColours({ letter: lookLetter, role: slide.role, exampleBackgrounds: round.inputs.exampleBackgrounds ?? [], exampleSolid: round.inputs.exampleSolid, exampleColours: round.inputs.exampleColours, brand }),
          fonts: { heading: exampleType?.heading?.family ?? brand.headingFont, body: exampleType?.body?.family ?? brand.bodyFont },
          logoBox: plan.logoBox,
          sameSeries: index > 0,
          greyReference: grey,
          hasPhoto: trend ? trendPhotos.length > 0 : Boolean(photo),
        })
        // This slide's own calls. Its figure is stored with it so a re-run that skips it still counts it.
        const tally = createStylePaintCostTally(round.workspaceId)
        const paintOnce = async (extra: string) => {
          sentVendor = true
          const call = tally.paint()
          const image = await generateGraphicImage({
            model: DEFAULT_GPT_IMAGE_MODEL,
            fallbackModels: ['seedream-pro'],
            aspectRatio: carouselPaintSize().aspectRatio,
            seedreamSize: seedreamStylePaintSize().seedreamSize,
            prompt: extra ? `${prompt}\n${extra}` : prompt,
            referenceImageUrls: refs,
            referenceLabels: labels,
            quality: 'medium',
            usageTag: `style-set.${round.id}.${letter}.${index}`,
            attribution: call.attribution,
            // Face scans report here: they must not stand in for a paint that reported nothing.
            referenceAttribution: tally.side().attribution,
            budgetMs: PAINT_BUDGET_MS,
          })
          sawBytes = true
          // A rung that timed out before this one answered may have been billed and reported nothing.
          if (rungsMayHavePainted(image.fellBackFrom ?? [])) call.unaccounted()
          return fitPaintedToCarousel(image.bytes)
        }
        await savePaintState(service, round.workspaceId, variation.id, state(index))
        let png = await paintOnce('')
        // Read the words before the logo goes on: the check judges what the painter drew, and a
        // lettered logo file (ENG-1648, "ATP") is ours, not a stray word.
        let words = await wordCheck(png, line, allowed, tally)
        // One repaint, early in the step only: late in the step a flagged slide keeps its warning.
        if (wordCheckNeedsRepaint(words) && Date.now() - startedAt < REPAINT_UNTIL_MS && roomFor(PAINT_BUDGET_MS + AFTER_PAINT_MS)) {
          try {
            const retry = await paintOnce(wordCheckRepaintHint(words))
            const retryWords = await wordCheck(retry, line, allowed, tally)
            if (preferWordCheck(retryWords, words)) {
              png = retry
              words = retryWords
            }
          } catch (error) {
            console.error('[style-generation] word-check redraw failed', { letter, index, error: error instanceof Error ? error.message : String(error) })
          }
        }
        const logoArea = await logoAreaOrNothing(png, plan.logoBox)
        let logo: StyleSlideCheck['logo'] = 'missing'
        if (logoBytes) {
          const laid = await layLogoOnPaintedSlide({ painted: png, logo: logoBytes, placement: brand.logoPlacement })
          png = laid.png
          logo = 'laid'
        }
        const zones = spec.roles[index]?.zones.map((zone) => zone.box) ?? []
        const layout = checkPlannedBoxes(zones, plan.logoBox)
        const assetId = await storePaintedPng(service, round, slide.path, png)
        slides[index] = {
          ...slide,
          ready: true,
          assetId,
          checks: { words: words.words, unplanned: words.unplanned, ...layout, logo, ...(logoArea ? { logoArea } : {}) },
          costUsd: tally.totalUsd(),
          // The slide a killed attempt was painting: that paint's cost is lost for good.
          costComplete: index !== paintState.pendingSlide && tally.painted() && tally.complete(),
        }
        await savePaintState(service, round.workspaceId, variation.id, state(null))
        coverUrl = coverUrl ?? await signPath(service, slide.path)
      }
      const shared = (round.inputs.readingCostUsd ?? 0) + (round.inputs.planningCostUsd ?? 0)
      const ownUsd = slides.reduce((sum, slide) => sum + (slide.costUsd ?? 0), 0)
      painted.outcome = 'painted'
      return {
        outcome: 'painted' as const,
        costUsd: setSettleCostUsd({ sharedUsd: shared, setCount: STYLE_LETTERS.length, ownUsd }),
        // A slide stored before costs were kept, or a paint lost to a killed attempt, keeps the hold.
        costComplete: !lostSpend && slides.length > 0 && slides.every((slide) => slide.costComplete === true),
      }
    } catch (error) {
      if (error instanceof StylePaintNeedsAnotherAttempt) throw error
      console.error('[style-generation] paint failed', { letter, sawBytes, sentVendor, error: error instanceof Error ? error.message : String(error) })
      painted.outcome = priorSpend ? 'unknown' : classifyStylePaintFailure(error, { sawBytes, sentVendor })
      return { outcome: painted.outcome }
    }
  })
  const after = (await listStyleVariations(service, round.id)).find((row) => row.id === variation.id)
  const state = stylePaintStateSchema.parse(after?.paint_state ?? paintState)
  if ('ok' in finished && !finished.ok) {
    // The hold errored but the set is still `held`: the deduct may have gone through (or did, and
    // only the record failed). Nothing paints, nothing is refunded, and ops are told, as for any
    // charge that cannot be confirmed. A retry stays refused until the hold is resolved.
    if (finished.outcome === 'error' && after?.charge_status === 'held') {
      await reportOpsAlert(service, {
        kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
        dedupeKey: styleSetDedupeKey(variation.id),
        message: `Style set ${letter} version ${variation.version} could not confirm its hold (${finished.message}). Check the client's usage.`,
        context: { variationId: variation.id, generationId: round.id, chargeStatus: 'held' },
      }).catch(() => undefined)
      await savePaintState(service, round.workspaceId, variation.id, {
        ...state,
        status: 'failed',
        error: 'The charge for this set could not be confirmed, so it was not painted. The A47 team has been told.',
      })
      return
    }
    await savePaintState(service, round.workspaceId, variation.id, { ...state, status: 'failed', error: finished.message })
    return
  }
  if (!('ok' in finished) && finished.outcome !== 'settled' && finished.outcome !== 'already_finished') {
    const reason = finished.outcome === 'indeterminate'
      ? 'The paint finished in a way that could not be confirmed, so the hold was kept.'
      : 'This set could not be painted. The hold was returned.'
    // A refund that could not be confirmed outranks a stop's "Nothing was charged".
    const error = finished.outcome === 'indeterminate' && /Nothing was charged/.test(state.error ?? '') ? reason : (state.error ?? reason)
    await savePaintState(service, round.workspaceId, variation.id, { ...state, status: 'failed', error })
    return
  }
  if (!('ok' in finished)) {
    // `already_finished`: something else moved the charge. Only a set that painted every slide is ready.
    if (painted.outcome !== 'painted') {
      await savePaintState(service, round.workspaceId, variation.id, {
        ...state,
        status: 'failed',
        error: state.error ?? 'This set could not be painted. The A47 team will check its charge.',
      })
      return
    }
    await savePaintState(service, round.workspaceId, variation.id, {
      ...state,
      status: 'ready',
      error: null,
      // ENG-1545 — a version from notes that finishes is the one on screen, even after a restore meanwhile.
      ...(spec.refine ? { restoredAt: new Date().toISOString() } : {}),
    })
  }
}

export async function finishStyleRound(service: SupabaseClient, job: StyleGenerationJob): Promise<void> {
  const round = await loadRound(service, job)
  const rows = await listStyleVariations(service, round.id)
  // The main job and a retry job both end here. Whichever finishes while another set is still in
  // the queue or painting leaves the round running; the last one to finish closes it.
  const stillPainting = STYLE_LETTERS.some((letter) => {
    const paint = stylePaintStateSchema.safeParse(latestVariation(rows, letter)?.paint_state)
    return paint.success && (paint.data.status === 'queued' || paint.data.status === 'painting')
  })
  if (stillPainting) return
  // ENG-1545 — a painted set stays painted when a later version from notes fails: the round that
  // was charged must not turn `failed` (and hand back its place in the week) over a refine.
  // Any painted version counts (the current one is painted whenever one is). ENG-2419 — so does a version
  // removed after 30 days unsaved that had painted: its letter's newest version may be a failed refine.
  const ready = rows.some((row) => {
    const paint = stylePaintStateSchema.safeParse(row.paint_state)
    return paint.success && (paint.data.status === 'ready' || paint.data.removedFrom === 'ready')
  })
  await writeRound(
    service,
    round,
    { ...round.inputs, stage: 'done', error: ready ? null : (round.inputs.error ?? 'None of the five sets could be painted.') },
    ready ? 'ready' : 'failed',
  )
}

export async function expireStyleReading(service: SupabaseClient, job: StyleGenerationJob): Promise<void> {
  const round = await loadRound(service, job)
  if (round.inputs.stage !== 'awaiting_approval') return
  await failRound(service, round, 'This round was left on the reading step, so nothing was painted and it no longer counts toward this week.')
}

export async function markPaintUnknown(service: SupabaseClient, job: StyleGenerationJob, letter: StyleLetter): Promise<void> {
  const round = await loadRound(service, job)
  const variation = latestVariation(await listStyleVariations(service, round.id), letter)
  if (!variation) return
  const paint = stylePaintStateSchema.safeParse(variation.paint_state)
  if (!paint.success || paint.data.status === 'ready') return
  const held = variation.charge?.result
  if (variation.charge_status === 'held' && held?.status === 'ok') {
    await finishStyleSetCharge(service, {
      charge: held as Extract<WorkspaceChargeResult, { status: 'ok' }>,
      variationId: variation.id,
      letter,
      version: variation.version,
      result: 'unknown',
    }).catch(() => undefined)
  }
  await savePaintState(service, round.workspaceId, variation.id, {
    ...paint.data,
    status: 'failed',
    error: 'This set stopped midway. The hold was kept because the paint could not be confirmed.',
  })
}

/** Signs stored paths. The screen polls this. */
export async function presentSignedStyleGeneration(
  service: SupabaseClient,
  workspaceId: string,
  generationId: string,
  /** ENG-1545 — one letter's slides from another of its versions. */
  show?: { letter: StyleLetter; version: number } | null,
): Promise<StyleGenerationView | null> {
  // ENG-2419 — opening a round is activity: its unsaved letters wait another 30 days.
  await touchStyleRound(service, workspaceId, generationId, { quiet: true })
  const round = await readStyleGeneration(service, workspaceId, generationId)
  if (!round) return null
  const variations = await listStyleVariations(service, round.id)
  const paths = [
    ...(round.inputs.reference?.slides.map((slide) => slide.path) ?? []),
    ...variations.flatMap((row) => {
      const paint = stylePaintStateSchema.safeParse(row.paint_state)
      // ENG-2419 — a removed version's files are gone: nothing to sign.
      return paint.success && !paint.data.removed ? paint.data.slides.filter((slide) => slide.ready).map((slide) => slide.path) : []
    }),
  ]
  const signed = new Map<string, string | null>()
  await Promise.all(paths.map(async (path) => { signed.set(path, await signPath(service, path)) }))
  return styleGenerationView({
    id: round.id,
    status: round.status,
    inputs: round.inputs,
    variations,
    sign: (path) => signed.get(path) ?? null,
    refineHoldCents: styleRedoHoldCents(),
    show: show ?? null,
    trendTags: (id) => trendFormatById(id)?.suggestedTags ?? [],
  })
}

/** How long a finished round with nothing saved from it stays on the Styles tile. */
const UNSAVED_ROUND_DAYS = 7

export async function activeStyleGeneration(service: SupabaseClient, workspaceId: string) {
  const round = await findRunningStyleGeneration(service, workspaceId)
    ?? await findUnsavedReadyStyleGeneration(service, workspaceId, Date.now() - UNSAVED_ROUND_DAYS * 86_400_000)
  if (!round) return null
  const view = styleGenerationView({
    id: round.id,
    status: round.status,
    inputs: round.inputs,
    variations: await listStyleVariations(service, round.id),
    sign: () => null,
  })
  return styleGenerationActive(view)
}

export async function adoptVariation(
  service: SupabaseClient,
  job: StyleGenerationJob,
  letter: StyleLetter,
  name: string,
  useNow: boolean,
  videoCover = false,
): Promise<{ referenceSetId: string }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal(STYLE_GENERATOR_OWNER_OR_STAFF, 403)
  // ENG-1545 — the version on screen (restored or newest painted), not a newer one still painting.
  const variation = currentVariation(await listStyleVariations(service, round.id), letter)
  if (!variation) throw new StyleRoundRefusal('That set was not found', 404)
  const paint = stylePaintStateSchema.safeParse(variation.paint_state)
  if (!paint.success || paint.data.status !== 'ready') {
    throw new StyleRoundRefusal('That set is not ready to save yet.', 400)
  }
  const assetIds = paint.data.slides.map((slide) => slide.assetId).filter((id): id is string => Boolean(id))
  if (assetIds.length !== paint.data.slides.length) throw new StyleRoundRefusal('That set is missing a slide.', 400)
  const cleanName = normaliseSetName(name)
  if (!cleanName) throw new StyleRoundRefusal('The name needs to be 1–120 characters.', 400)
  const set = await createReferenceSet(service, {
    workspaceId: round.workspaceId,
    brandKitId: round.brandKitId,
    name: cleanName,
    origin: 'generated',
    assetIds,
  })
  const { error } = await service
    .from('brand_kit_reference_sets')
    .update({ generated_variation_id: variation.id, ...(videoCover ? { video_cover: true } : {}) })
    .eq('id', set.id)
    .eq('client_workspace_id', round.workspaceId)
  if (error) throw new Error(`style generations: could not link the saved set: ${error.message}`)
  const cover = paint.data.slides[0]
  const end = paint.data.slides[paint.data.slides.length - 1]
  if (cover?.assetId) await setReferenceSetItemRole(service, round.workspaceId, set.id, cover.assetId, 'cover')
  if (end?.assetId && end.assetId !== cover?.assetId) await setReferenceSetItemRole(service, round.workspaceId, set.id, end.assetId, 'closing')
  await updateStyleVariation(service, round.workspaceId, variation.id, { adoptedReferenceSetId: set.id })
  if (useNow) await selectReferenceSetAsStyle(service, round.workspaceId, set.id)
  return { referenceSetId: set.id }
}

export async function openRetry(
  service: SupabaseClient,
  job: StyleGenerationJob,
  letter: StyleLetter,
): Promise<{ version: number; variationId: string }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal(STYLE_GENERATOR_OWNER_OR_STAFF, 403)
  const rows = await listStyleVariations(service, round.id)
  const variation = latestVariation(rows, letter)
  if (!variation) throw new StyleRoundRefusal('That set was not found', 404)
  const paint = stylePaintStateSchema.safeParse(variation.paint_state)
  if (!paint.success || paint.data.status !== 'failed') {
    throw new StyleRoundRefusal('Only a set that failed can be tried again.', 409)
  }
  // ENG-2419 — removed after 30 days unsaved: its slides are gone, so it is a new round's to paint.
  if (paint.data.removed) throw new StyleRoundRefusal(UNSAVED_LETTER_REMOVED, 409)
  if (round.status === 'failed') {
    // A round that failed outright gave its place in the week back. Painting it again is a new round.
    throw new StyleRoundRefusal('This round did not finish. Start a new round instead.', 409)
  }
  if (variation.charge_status === 'held' || variation.charge_status === 'settling' || variation.charge_status === 'refunding') {
    throw new StyleRoundRefusal('That set\'s charge is still being settled.', 409)
  }
  if (variation.charge_status === 'settled' || variation.charge_status === 'indeterminate') {
    // Charged, or not confirmed either way: a redo could charge the client twice. Ops resolve it.
    throw new StyleRoundRefusal('The A47 team is checking this set\'s charge, so it cannot be painted again yet.', 409)
  }
  if (round.status !== 'running') {
    const other = await findRunningStyleGeneration(service, round.workspaceId)
    if (other && other.id !== round.id) throw alreadyRunning(other.id)
  }
  // Never charged (refused at the weekly cap, out of usage, or stopped before its hold): it is not a
  // redo. A new version would skip the cap and take the redo price, so the same set goes back in the
  // queue and its hold is checked as a fresh set's.
  if (!variation.charge_status) {
    // The round reopens first: if that fails, nothing was queued; if the requeue then loses to
    // another retry, that retry's job paints the set in the reopened round.
    if (round.status !== 'running') await reopenRound(service, round)
    let requeued: boolean
    try {
      requeued = await requeueUnchargedVariation(service, variation.id, { ...paint.data, status: 'queued', done: 0, pendingSlide: null, error: null })
    } catch (error) {
      if (round.status !== 'running') await finishStyleRound(service, job).catch(() => undefined)
      throw error
    }
    if (!requeued) throw new StyleRoundRefusal('That set is already being tried again.', 409)
    return { version: variation.version, variationId: variation.id }
  }
  const version = variation.version + 1
  const slides = paint.data.slides.map((slide, index) => ({
    ...slide,
    path: `${round.workspaceId}/${round.brandKitId}/style-sets/${round.id}/${letter}/v${version}/${index}.png`,
    ready: false,
    assetId: null,
    checks: null,
  }))
  const next: StylePaintState = {
    ...paint.data,
    status: 'queued',
    done: 0,
    slides: slides.map(({ reused: _reused, ...slide }) => slide),
    pendingSlide: null,
    error: null,
    // ENG-1545 — a version from notes keeps its planned changes; their cost was the failed version's.
    ...(paint.data.refine ? { refine: { ...paint.data.refine, costUsd: 0, costComplete: true } } : {}),
    restoredAt: undefined,
  }
  const spec = variation.spec
  // The round reopens first: if another round took the brand meanwhile, no orphan version is left.
  if (round.status !== 'running') await reopenRound(service, round)
  let variationId: string
  try {
    variationId = await insertPlannedVariation(service, round.workspaceId, round.id, {
      letter,
      version,
      parentVariationId: variation.id,
      parent: { letter, version: variation.version },
      spec,
      previewPaths: slides.map((slide) => ({ path: slide.path, label: slide.label })),
    }, next)
  } catch (error) {
    // A second click lost to the first: that click's job owns the reopened round, so it is left open.
    if (isUniqueViolation(error)) throw new StyleRoundRefusal('That set is already being tried again.', 409)
    if (round.status !== 'running') await finishStyleRound(service, job).catch(() => undefined)
    throw error
  }
  return { version, variationId }
}

/**
 * ENG-1545 — a new version of a painted set from notes pinned to its slides. Paid as a redo (the
 * hold for any version after 1, settled at its real cost), outside the three rounds a week, at most
 * three per set. The notes are frozen on the new version's plan; the retry job paints it
 * (`paintOneVariation` → `paintRefinedSlides`).
 */
export async function openRefine(
  service: SupabaseClient,
  job: StyleGenerationJob,
  letter: StyleLetter,
  body: RefineStyleVariationBody,
): Promise<{ version: number; variationId: string; usageCents: number }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal(STYLE_GENERATOR_OWNER_OR_STAFF, 403)
  if (round.status === 'failed') throw new StyleRoundRefusal('This round did not finish. Start a new round instead.', 409)
  const rows = await listStyleVariations(service, round.id)
  const painting = (row: VariationRowForView | null) => {
    const paint = stylePaintStateSchema.safeParse(row?.paint_state)
    return paint.success && (paint.data.status === 'queued' || paint.data.status === 'painting')
  }
  if (round.status === 'running' || STYLE_LETTERS.some((each) => painting(latestVariation(rows, each)))) {
    throw new StyleRoundRefusal('Wait for the round to finish painting, then pin your notes.', 409)
  }
  const own = rows.filter((row) => row.letter === letter)
  const fromRow = own.find((row) => row.version === body.fromVersion)
  if (!fromRow) throw new StyleRoundRefusal('That version was not found', 404)
  const from = stylePaintStateSchema.safeParse(fromRow.paint_state)
  if (!from.success || from.data.status !== 'ready') throw new StyleRoundRefusal('Only a painted version can take notes.', 409)
  if (body.notes.some((note) => note.slide > from.data.slides.length)) {
    throw new StyleRoundRefusal('A note points at a slide this version does not have.', 400)
  }
  const latest = latestVariation(rows, letter)!
  if (latest.charge_status === 'held' || latest.charge_status === 'settling' || latest.charge_status === 'refunding') {
    throw new StyleRoundRefusal('That set\'s charge is still being settled.', 409)
  }
  const refined = own.filter((row) => row.spec?.refine && stylePaintStateSchema.safeParse(row.paint_state).data?.status !== 'failed')
  if (refined.length >= STYLE_REFINES_PER_SET) {
    throw new StyleRoundRefusal(`This set already has ${STYLE_REFINES_PER_SET} versions from notes. Start a new round for more.`, 409)
  }
  const other = await findRunningStyleGeneration(service, round.workspaceId)
  if (other && other.id !== round.id) throw alreadyRunning(other.id)
  const version = latest.version + 1
  const { refine: _earlier, ...base } = fromRow.spec as BrandStyleSpec
  const spec: BrandStyleSpec = {
    ...base,
    refine: { fromVersion: fromRow.version, notes: body.notes, ...(body.runOnA47 ? { runOnA47: true } : {}) },
  }
  const slides = from.data.slides.map((slide, index) => ({
    role: slide.role,
    label: slide.label,
    path: `${round.workspaceId}/${round.brandKitId}/style-sets/${round.id}/${letter}/v${version}/${index}.png`,
    ready: false,
    assetId: null,
    checks: null,
  }))
  const next: StylePaintState = {
    status: 'queued',
    name: from.data.name,
    description: from.data.description,
    done: 0,
    total: slides.length,
    slides,
    pendingSlide: null,
    error: null,
  }
  // The round reopens first, as for a retry: one running round per brand.
  await reopenRound(service, round)
  let variationId: string
  try {
    variationId = await insertPlannedVariation(service, round.workspaceId, round.id, {
      letter,
      version,
      parentVariationId: fromRow.id,
      parent: { letter, version: fromRow.version },
      spec,
      previewPaths: slides.map((slide) => ({ path: slide.path, label: slide.label })),
    }, next)
  } catch (error) {
    // A second click lost to the first: that click's job owns the reopened round, so it is left open.
    if (isUniqueViolation(error)) throw new StyleRoundRefusal('That set is already being changed.', 409)
    await finishStyleRound(service, job).catch(() => undefined)
    throw error
  }
  return { version, variationId, usageCents: styleRedoHoldCents() }
}

/** ENG-1545 — shows (and saves) an earlier painted version again. Free: nothing is repainted. */
export async function restoreVariationVersion(
  service: SupabaseClient,
  job: StyleGenerationJob,
  letter: StyleLetter,
  version: number,
): Promise<{ letter: StyleLetter; currentVersion: number }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal(STYLE_GENERATOR_OWNER_OR_STAFF, 403)
  const rows = await listStyleVariations(service, round.id)
  const target = rows.find((row) => row.letter === letter && row.version === version)
  if (!target) throw new StyleRoundRefusal('That version was not found', 404)
  const latest = stylePaintStateSchema.safeParse(latestVariation(rows, letter)?.paint_state)
  if (latest.success && (latest.data.status === 'queued' || latest.data.status === 'painting')) {
    throw new StyleRoundRefusal('Wait for the new version to finish painting.', 409)
  }
  const paint = stylePaintStateSchema.safeParse(target.paint_state)
  if (!paint.success || paint.data.status !== 'ready') throw new StyleRoundRefusal('Only a painted version can be restored.', 409)
  await savePaintState(service, round.workspaceId, target.id, { ...paint.data, restoredAt: new Date().toISOString() })
  return { letter, currentVersion: version }
}

async function reopenRound(service: SupabaseClient, round: StyleGenerationRow): Promise<void> {
  try {
    await writeRound(service, round, { ...round.inputs, stage: 'painting', error: null }, 'running')
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const other = await findRunningStyleGeneration(service, round.workspaceId)
    throw other ? alreadyRunning(other.id) : new StyleRoundRefusal(ALREADY_RUNNING, 409)
  }
}

/** Stop a round still on the reading step. Nothing has been charged yet, so nothing is refunded. */
export async function cancelStyleRound(service: SupabaseClient, job: StyleGenerationJob): Promise<void> {
  const round = await loadRound(service, job)
  if (round.status !== 'running' || round.inputs.stage !== 'awaiting_approval' || round.inputs.approved) {
    throw new StyleRoundRefusal('Only a round waiting on the reading step can be cancelled.', 409)
  }
  const done = await saveStyleGeneration(service, round.workspaceId, round.id, {
    ...round.inputs,
    stage: 'done',
    error: 'This round was cancelled on the reading step. Nothing was charged.',
  }, 'failed', round.updatedAt)
  if (!done) throw new StyleRoundRefusal('The round moved on. Reload to see where it is.', 409)
}

/** How long each stage may sit without a write before the round counts as stuck. */
const STALE_AFTER_MS = {
  reading: 20 * 60_000,
  // The job waits 24 h for the approval, then closes the round itself.
  awaiting_approval: 25 * 3_600_000,
  painting: 3 * 3_600_000,
  done: 20 * 60_000,
} as const

/**
 * A running round whose job died blocks the brand (one running round per brand). Before refusing
 * a new round, a stuck one is closed. Returns true when it was.
 */
export async function releaseStaleRound(service: SupabaseClient, round: StyleGenerationRow, now: number): Promise<boolean> {
  const idle = now - Date.parse(round.updatedAt)
  if (!(idle > STALE_AFTER_MS[round.inputs.stage])) return false
  const job = { generationId: round.id, workspaceId: round.workspaceId, actorUserId: round.createdBy ?? '' }
  if (round.inputs.stage === 'reading' || round.inputs.stage === 'awaiting_approval') {
    return saveStyleGeneration(service, round.workspaceId, round.id, {
      ...round.inputs,
      stage: 'done',
      error: 'This round stopped on the reading step. Nothing was charged.',
    }, 'failed', round.updatedAt)
  }
  await stopRound(service, job)
  const after = await readStyleGeneration(service, round.workspaceId, round.id)
  return after?.status !== 'running'
}

/** The workflow's last word when a step it cannot recover from throws. Keeps the brand unlocked. */
export async function stopRound(service: SupabaseClient, job: StyleGenerationJob): Promise<void> {
  const round = await readStyleGeneration(service, job.workspaceId, job.generationId)
  if (!round || round.status !== 'running') return
  const rows = await listStyleVariations(service, round.id)
  const open = rows.filter((row) => row.charge_status === 'held' || row.charge_status === 'settling' || row.charge_status === 'refunding')
  for (const row of rows) {
    const paint = stylePaintStateSchema.safeParse(row.paint_state)
    if (!paint.success || paint.data.status === 'ready' || paint.data.status === 'failed') continue
    await savePaintState(service, round.workspaceId, row.id, {
      ...paint.data,
      status: 'failed',
      error: row.charge_status ? 'This set stopped midway. The A47 team will check its charge.' : 'This set stopped before it was charged.',
    })
  }
  if (rows.length === 0) {
    await failRound(service, round, 'This round stopped before painting. Nothing was charged.')
    return
  }
  if (open.length > 0) {
    await reportOpsAlert(service, {
      kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
      dedupeKey: `style-round-stopped:${round.id}`,
      message: `Style round ${round.id} stopped with ${open.length} set charge(s) not finished. Check the client's usage.`,
      context: { generationId: round.id, variationIds: open.map((row) => row.id) },
    }).catch(() => undefined)
  }
  await finishStyleRound(service, job)
}

export async function abandonUnstartedRetry(
  service: SupabaseClient,
  job: StyleGenerationJob,
  variationId: string,
): Promise<void> {
  const round = await loadRound(service, job)
  const row = (await listStyleVariations(service, round.id)).find((variation) => variation.id === variationId)
  const paint = stylePaintStateSchema.safeParse(row?.paint_state)
  if (!paint.success || paint.data.status !== 'queued') return
  await savePaintState(service, round.workspaceId, variationId, {
    ...paint.data,
    status: 'failed',
    error: 'The retry did not start. Nothing new was charged.',
  })
  await finishStyleRound(service, job)
}

export function assertLetter(value: string): StyleLetter {
  if (!isStyleLetter(value)) throw new StyleRoundRefusal('A set is a letter from A to E.', 400)
  return value
}
