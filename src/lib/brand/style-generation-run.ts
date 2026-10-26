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
import { callOpenRouter, GEMINI_FLASH_LATEST_MODEL } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { staffStillAuthorised } from '@/lib/brand/style-generation-access'
import {
  classifyStylePaintFailure,
  createStylePaintCostTally,
  rungsMayHavePainted,
  runChargedPaint,
  StylePaintNeedsAnotherAttempt,
  type StylePaintCostTally,
} from '@/lib/brand/style-generation-charge'
import {
  isStyleLetter,
  styleGenerationActive,
  styleGenerationView,
  stylePaintStateSchema,
  STYLE_LETTERS,
  type StyleGenerationInputs,
  type StyleGenerationView,
  type StyleLetter,
  type StylePaintState,
  type StyleSlideCheck,
} from '@/lib/brand/style-generation-contract'
import { blankExamplePng, checkLogoArea, fitPaintedToCarousel, greyReferencePng, layLogoOnPaintedSlide, measureExamplePage } from '@/lib/brand/style-generation-logo'
import {
  approvedPreviewFromPiece,
  buildVariationPlan,
  carouselPaintSize,
  checkPlannedBoxes,
  describeExample,
  describeLook,
  paintColours,
  readingFromReference,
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
import { STYLE_SET_CHARGE_INDETERMINATE_KIND, finishStyleSetCharge, styleSetDedupeKey } from '@/lib/usage/style-set-billing'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import type { WorkspaceChargeResult } from '@/lib/usage/workspace-billing'
import { analyseReferenceSlide, type ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { checkGraphicWords } from '@/lib/content/graphic-word-check'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { DEFAULT_BRAND_COLORS, type BrandColors } from '@/types/brand-kit'

export class StyleRoundRefusal extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 | 429,
    /** Extra fields for the JSON body, e.g. the running round a 409 points at. */
    readonly detail: Record<string, string> = {},
  ) {
    super(message)
    this.name = 'StyleRoundRefusal'
  }
}

export const ALREADY_RUNNING = 'A style round is already running for this brand.'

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
  const round = await readStyleGeneration(service, job.workspaceId, job.generationId)
  if (!round) throw new StyleRoundRefusal('The round was not found', 404)
  return round
}

async function authorised(service: SupabaseClient, round: StyleGenerationRow, job: StyleGenerationJob): Promise<boolean> {
  return staffStillAuthorised(service, round.workspaceId, round.createdBy ?? job.actorUserId)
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

function hexColour(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const match = value.trim().match(/^#?([0-9a-fA-F]{6})$/)
  return match ? `#${match[1].toLowerCase()}` : fallback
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
  const colors = kit.colors ?? {}
  const palette = {
    background: hexColour(colors.background, DEFAULT_BRAND_COLORS.background),
    foreground: hexColour(colors.text, DEFAULT_BRAND_COLORS.text),
    accent: hexColour(colors.accent, DEFAULT_BRAND_COLORS.accent),
  }
  const identity = kit.visual_identity ?? {}
  const look = [identity.mood, identity.typography, identity.photography_style]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ')
    .slice(0, 400)
  const { data: catalog, error: catalogError } = await service
    .from('system_font_catalog')
    .select('id, family_name')
    .limit(30)
  if (catalogError) throw new Error(`style generations: could not read fonts: ${catalogError.message}`)
  const faces = (catalog ?? []) as Array<{ id: string; family_name: string }>
  if (faces.length < 1) throw new StyleRoundRefusal('This brand has no fonts yet, so a set cannot be planned.', 400)
  const { data: selections } = await service
    .from('brand_kit_font_selections')
    .select('role, system_font_id')
    .eq('brand_kit_id', round.brandKitId)
    .eq('client_workspace_id', round.workspaceId)
  const chosen = new Map(((selections ?? []) as Array<{ role: string; system_font_id: string | null }>).map((row) => [row.role, row.system_font_id]))
  const face = (id: string | null | undefined) => faces.find((row) => row.id === id) ?? faces[0]!
  const heading = face(chosen.get('heading'))
  const body = face(chosen.get('body')) ?? faces[Math.min(1, faces.length - 1)]!
  const { data: logo } = await service
    .from('brand_kit_assets')
    .select('storage_path')
    .eq('client_workspace_id', round.workspaceId)
    .eq('kind', 'logo')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return {
    colours: [palette.background, palette.foreground, palette.accent, hexColour(colors.primary, DEFAULT_BRAND_COLORS.primary)],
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
  for (const row of (data ?? []) as Array<Parameters<typeof approvedPreviewFromPiece>[0]>) {
    const preview = approvedPreviewFromPiece(row)
    if (preview) return { contentOutputId: row.id, ...preview }
  }
  return null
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

export async function readReferenceRound(service: SupabaseClient, job: StyleGenerationJob): Promise<{ continue: boolean }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) {
    await failRound(service, round, 'The person who started this round is no longer on the A47 team, so it was stopped.')
    return { continue: false }
  }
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
    const reading = readingFromReference({ slides: analysed, brandColours: brand.colours })
    const inputs: StyleGenerationInputs = {
      ...round.inputs,
      stage: 'reading',
      reference,
      brand,
      story,
      layout: reading.layout,
      reading: { keep: reading.keep, leaveOut: reading.leaveOut },
      readingCostUsd: readingCost,
      error: null,
    }
    await writeRound(service, round, inputs)
    return { continue: true }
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
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal('Only the A47 team can generate style sets.', 403)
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
    await failRound(service, round, 'The person who started this round is no longer on the A47 team, so it was stopped.')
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
  for (const [index, slide] of (painting.reference?.slides ?? []).entries()) {
    const bytes = await downloadBytes(service, slide.path)
    if (!bytes) continue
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
  const plans = await Promise.all(STYLE_LETTERS.map(async (letter) => {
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
    exampleLook,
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
  const existing = await service.from('brand_kit_assets').select('id').eq('brand_kit_id', round.brandKitId).eq('sha1', sha1).maybeSingle()
  if (existing.error || !existing.data) throw new Error('style generations: could not store a slide')
  return (existing.data as { id: string }).id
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
    await failRound(service, round, 'The person who started this round is no longer on the A47 team, so it was stopped.')
    // A re-run (the step retries) can land here with the hold placed and slides painted.
    if (open?.variation.charge_status === 'held') {
      await stopSetBeforePaint(service, round, open.variation, letter, open.paint, {
        uncharged: 'The round was stopped. Nothing was charged.',
        held: 'The person who started this round is no longer on the A47 team, so this set stopped midway. The hold was kept because the paint could not be confirmed.',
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
  const priorSpend = lostSpend || paintState.slides.some(slideAlreadyPainted)
  // Read after the charge is finished; a closure write that TypeScript cannot see through.
  const painted: { outcome: 'painted' | 'failed' | 'unknown' } = { outcome: 'failed' }
  const finished = await runChargedPaint(service, {
    workspaceId: round.workspaceId,
    actorUserId: actor,
    generationId: round.id,
    variationId: variation.id,
    letter,
    version: variation.version,
    runOnA47: round.inputs.runOnA47 === true,
  }, async () => {
    let sawBytes = false
    let sentVendor = priorSpend
    try {
      const logoBytes = brand.logoPath ? await downloadBytes(service, brand.logoPath) : null
      const { data: workspace } = await service.from('client_workspaces').select('name').eq('id', round.workspaceId).maybeSingle()
      const allowed = [typeof (workspace as { name?: string } | null)?.name === 'string' ? (workspace as { name: string }).name : ''].filter(Boolean)
      const layoutRefs = round.inputs.reference?.slides.slice(0, 2) ?? []
      const grey = styleAxis(letter).greyReference
      const referenceUrls: string[] = []
      for (const slide of layoutRefs) {
        // The blanked copy when there is one; rounds prepared before ENG-1569 only have the raw example.
        const path = grey ? round.inputs.greyByPath?.[slide.path] : (round.inputs.maskedByPath?.[slide.path] ?? slide.path)
        if (!path) continue
        const url = await signPath(service, path)
        if (url) referenceUrls.push(url)
      }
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
        const refs = index === 0
          ? [...referenceUrls, ...(photo ? [photo] : [])].slice(0, 4)
          : [...(coverUrl ? [coverUrl] : []), ...referenceUrls.slice(0, 1), ...(photo ? [photo] : [])].slice(0, 4)
        const labels = index === 0
          ? refs.map((_, refIndex) => (photo && refIndex === refs.length - 1 ? 'content' : 'layout'))
          : refs.map((_, refIndex) => (refIndex === 0 && coverUrl ? 'same series' : 'layout'))
        const prompt = slidePaintPrompt({
          letter,
          plannedLine: line,
          layoutNotes: plan.lines.length ? (round.inputs.reading?.keep.filter((item) => item.checked).map((item) => item.text) ?? []) : [],
          referenceMood: round.inputs.exampleLook ?? 'the example\'s arrangement',
          brandLook: brand.lookInWords,
          palette: brand.palette,
          colours: paintColours({ letter, role: slide.role, exampleBackgrounds: round.inputs.exampleBackgrounds ?? [], brand }),
          fonts: { heading: brand.headingFont, body: brand.bodyFont },
          logoBox: plan.logoBox,
          sameSeries: index > 0,
          greyReference: grey,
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
    await savePaintState(service, round.workspaceId, variation.id, { ...state, status: 'failed', error: state.error ?? reason })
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
    await savePaintState(service, round.workspaceId, variation.id, { ...state, status: 'ready', error: null })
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
  const ready = STYLE_LETTERS.some((letter) => {
    const latest = latestVariation(rows, letter)
    const paint = stylePaintStateSchema.safeParse(latest?.paint_state)
    return paint.success && paint.data.status === 'ready'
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
): Promise<StyleGenerationView | null> {
  const round = await readStyleGeneration(service, workspaceId, generationId)
  if (!round) return null
  const variations = await listStyleVariations(service, round.id)
  const paths = [
    ...(round.inputs.reference?.slides.map((slide) => slide.path) ?? []),
    ...variations.flatMap((row) => {
      const paint = stylePaintStateSchema.safeParse(row.paint_state)
      return paint.success ? paint.data.slides.filter((slide) => slide.ready).map((slide) => slide.path) : []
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
): Promise<{ referenceSetId: string }> {
  const round = await loadRound(service, job)
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal('Only the A47 team can generate style sets.', 403)
  const variation = latestVariation(await listStyleVariations(service, round.id), letter)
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
    .update({ generated_variation_id: variation.id })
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
  if (!(await authorised(service, round, job))) throw new StyleRoundRefusal('Only the A47 team can generate style sets.', 403)
  const rows = await listStyleVariations(service, round.id)
  const variation = latestVariation(rows, letter)
  if (!variation) throw new StyleRoundRefusal('That set was not found', 404)
  const paint = stylePaintStateSchema.safeParse(variation.paint_state)
  if (!paint.success || paint.data.status !== 'failed') {
    throw new StyleRoundRefusal('Only a set that failed can be tried again.', 409)
  }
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
  const next: StylePaintState = { ...paint.data, status: 'queued', done: 0, slides, pendingSlide: null, error: null }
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
    if (round.status !== 'running') await finishStyleRound(service, job).catch(() => undefined)
    if (isUniqueViolation(error)) throw new StyleRoundRefusal('That set is already being tried again.', 409)
    throw error
  }
  return { version, variationId }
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
