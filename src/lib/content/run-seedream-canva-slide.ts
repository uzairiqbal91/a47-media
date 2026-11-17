import { createHash } from 'node:crypto'
import { ALL_EDITORS_REFUSED_PREFIX } from './slide-edit-card'
import type { SupabaseClient } from '@supabase/supabase-js'

import { queueCarouselSeedreamImageEdit } from '@/lib/ai/seedream-image-edit-jobs'
import { queueSeedreamLayerJob } from '@/lib/ai/seedream-layer-jobs'
import { downloadStoredImageAsBase64 } from '@/lib/storage/stored-picture-fetch'
import {
  mapCarouselRenderVariant,
  updateCarouselRenderVariantMetadataIf,
  type CarouselRenderVariant,
} from './carousel-render-variants'
import {
  isSeedreamCopyrightRefusal,
  isSeedreamUnprocessableImage,
  SEEDREAM_CANVA_EDIT_BUSY_MESSAGE,
  SEEDREAM_CANVA_INSUFFICIENT_CREDITS_MESSAGE,
  SEEDREAM_CANVA_UNEXPECTED_MESSAGE,
  SEEDREAM_CANVA_UNKNOWN_MESSAGE,
  SEEDREAM_CANVA_UNPROCESSABLE_MESSAGE,
  readSeedreamCanvaState,
  seedreamCanvaSlideLastSignalAt,
  SEEDREAM_CANVA_METADATA_KEY,
  withSeedreamCanvaSlide,
  type CarouselCopyrightFlag,
  type SeedreamCanvaFixReason,
  type SeedreamCanvaSlide,
  type SeedreamTextKeptAsImageReason,
} from './carousel-seedream-canva'
import type { SeedreamBoundingBoxSelection } from './carousel-seedream-edit'
import {
  analyseSeedreamLayerFonts,
  analyseSeedreamTextLayers,
  applySeedreamLayerFonts,
  absorbSeedreamColorDuplicates,
  bindSeedreamTextToStoredCopy,
  storedHeadlineIsCovered,
  checkCarouselSlideCopyright,
  joinSeedreamLineRuns,
  type SeedreamStoredCopyField,
  type SeedreamTextAnalysis,
  type SeedreamTextLayerSpec,
} from './carousel-seedream-canva-vision'
import {
  buildSeedreamCanvaManifest,
  buildSeedreamMissingPhotoLayer,
  buildSeedreamShadeLayer,
  findSeedreamAccentShapes,
  measureSeedreamTextLayer,
  rasterizeLayerIntoBox,
  seedreamLayerAssetSrc,
  splitSeedreamShapeLayer,
  type SeedreamAccentShape,
  type SeedreamShapeSplit,
  type SeedreamTextGeometry,
} from './seedream-canva-manifest'
import { createLazyCarouselOcrSession } from './eval/carousel-ocr-worker'
import { loadHtmlCarouselContext } from './render-html-carousel'
import { reconstructEditableCarouselSlide } from './prepare-carousel-editable-export'

export type SeedreamCanvaSlideAction = 'prepare' | 'fix' | 'regenerate' | 'scan'

/** Jobs that ended without keeping credits; a deliberate new attempt may pay again. */
const REFUNDED_JOB_STATUSES = new Set(['failed', 'expired'])
const WAITING_JOB_STATUSES = new Set(['queued', 'processing', 'persisting', 'persistence_incomplete'])

type RunParams = {
  client: SupabaseClient
  variantId: string
  position: number
  runToken: string
}

function safeError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 1_000)
}

/**
 * The same slide, source, and attempt always produce the same request key, so a crash, a lost
 * response, or "Start again" reuses the reserved job instead of reserving credits twice.
 */
export function stableSeedreamRequestKey(parts: string[]): string {
  const hex = createHash('sha256').update(parts.join('\n')).digest('hex')
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

async function loadVariant(client: SupabaseClient, variantId: string): Promise<CarouselRenderVariant> {
  const { data, error } = await client
    .from('content_render_variants')
    .select('*')
    .eq('id', variantId)
    .maybeSingle()
  if (error) throw new Error(`Seedream Canva variant load failed: ${error.message}`)
  if (!data) throw new Error('Seedream Canva variant not found')
  return mapCarouselRenderVariant(data as Record<string, unknown>)
}

/** The slide's own stored picture (ENG-588: an `A47` slide is read with the service client). */
async function download(url: string): Promise<Buffer> {
  const downloaded = await downloadStoredImageAsBase64(url)
  if (!downloaded) throw new Error('An image for this slide could not be downloaded')
  return Buffer.from(downloaded.base64, 'base64')
}

/**
 * Write this run's result for the slide, but only while the slide still belongs to this run.
 * A newer click (a new run token) wins; this run's late result is dropped.
 */
async function writeSlide(
  client: SupabaseClient,
  variantId: string,
  runToken: string,
  position: number,
  update: (slide: SeedreamCanvaSlide) => SeedreamCanvaSlide,
): Promise<boolean> {
  const result = await updateCarouselRenderVariantMetadataIf({
    client,
    variantId,
    retries: 12,
    buildPatch: (current) => {
      const state = readSeedreamCanvaState(current.renderMetadata)
      const slide = state.slides.find((candidate) => candidate.position === position)
      if (!slide || slide.runToken !== runToken) return null
      const next = { ...update(slide), updatedAt: new Date().toISOString() }
      return { [SEEDREAM_CANVA_METADATA_KEY]: withSeedreamCanvaSlide(state, next) }
    },
  })
  return result.applied
}

/** Stamped no more often than this: a heartbeat is only there to prove the workflow is alive. */
const HEARTBEAT_INTERVAL_MS = 60_000

/**
 * Say "this run is still alive" without changing the slide.
 *
 * A Seedream layer job can sit queued for many minutes, during which nothing about the slide
 * changes, and the operator was shown "this has probably stopped" while the workflow was in fact
 * still checking it every ten seconds. The heartbeat separates a slow provider from a dead run.
 */
async function touchSlideHeartbeat(
  client: SupabaseClient,
  variantId: string,
  runToken: string,
  position: number,
): Promise<void> {
  // A heartbeat is disposable, so nothing it hits may reach the caller: every slide of a carousel
  // shares one variant row, and thirteen workflows stamping it will lose compare-and-set races.
  // A lost heartbeat costs one check; letting it throw would fail a slide that is merely queued.
  await updateCarouselRenderVariantMetadataIf({
    client,
    retries: 1,
    variantId,
    buildPatch: (current) => {
      const state = readSeedreamCanvaState(current.renderMetadata)
      const slide = state.slides.find((candidate) => candidate.position === position)
      if (!slide || slide.runToken !== runToken) return null
      const lastSignal = seedreamCanvaSlideLastSignalAt(slide)
      if (lastSignal !== null && Date.now() - lastSignal < HEARTBEAT_INTERVAL_MS) return null
      const next = { ...slide, heartbeatAt: new Date().toISOString() }
      return { [SEEDREAM_CANVA_METADATA_KEY]: withSeedreamCanvaSlide(state, next) }
    },
  }).catch(() => undefined)
}

function toSelectionCoordinate(value: number): number {
  return Math.max(0, Math.min(999, Math.round(value * 999)))
}

const WHOLE_SLIDE: SeedreamBoundingBoxSelection = { type: 'bbox', x1: 0, y1: 0, x2: 999, y2: 999 }

/** The Seedream edit request for removing copyright risk: one box around every flagged picture. */
export function buildCopyrightFixEdit(flags: CarouselCopyrightFlag[]): {
  selection: SeedreamBoundingBoxSelection
  instruction: string
} {
  if (flags.length === 0) {
    return {
      selection: WHOLE_SLIDE,
      instruction: 'Replace any artwork that shows a character, mascot, emblem, or logo owned by a film, TV, anime, comic, game, toy, or brand franchise with an original design in a similar style, colour, and size that is not recognisable as any existing franchise. Keep all words, the publisher logo, people, and the background unchanged.',
    }
  }
  const x1 = Math.min(...flags.map((flag) => flag.box.x))
  const y1 = Math.min(...flags.map((flag) => flag.box.y))
  const x2 = Math.max(...flags.map((flag) => flag.box.x + flag.box.width))
  const y2 = Math.max(...flags.map((flag) => flag.box.y + flag.box.height))
  const selection: SeedreamBoundingBoxSelection = {
    type: 'bbox',
    x1: toSelectionCoordinate(x1),
    y1: toSelectionCoordinate(y1),
    x2: Math.max(toSelectionCoordinate(x1) + 1, toSelectionCoordinate(x2)),
    y2: Math.max(toSelectionCoordinate(y1) + 1, toSelectionCoordinate(y2)),
  }
  const labels = flags.map((flag) => flag.label).join('; ').slice(0, 600)
  return {
    selection,
    instruction: `Replace ${labels} with an original design in a similar style, colour, and size. It must not be recognisable as any existing character, logo, or franchise artwork. Keep all words and lettering unchanged.`,
  }
}

/**
 * Seedream sometimes can't split a slide into layers (usually one continuous photo with nothing
 * that stands apart). Redraw it as the same slide with clearly separate parts, for the operator to approve.
 */
export function buildLayerFriendlyRegeneratePrompt(): string {
  return [
    'Recreate the whole slide so it can be separated into clean layers.',
    'Keep exactly: every word of text and its position, font, size, and colour; the publisher logo; the overall layout, colours, and lighting; and what the photograph shows.',
    'Redraw the photograph as a crisp, high-quality photo with a clearly defined main subject that stands apart from the background, with sharp edges and distinct foreground, middle, and background.',
    'Keep the text on its darker area so it stays readable, with a clean transition into the photo instead of a heavy blur.',
  ].join(' ')
}

function queueFailure(error: unknown): Pick<SeedreamCanvaSlide, 'status' | 'error' | 'errorKind' | 'errorDetail'> | null {
  const message = safeError(error)
  if (/Insufficient credits/i.test(message)) {
    return { status: 'failed', error: SEEDREAM_CANVA_INSUFFICIENT_CREDITS_MESSAGE, errorKind: 'insufficient_credits', errorDetail: message }
  }
  if (/already active for this source/i.test(message)) {
    return { status: 'failed', error: SEEDREAM_CANVA_EDIT_BUSY_MESSAGE, errorKind: 'edit_busy', errorDetail: message }
  }
  return null
}

/** Reuse this slide's layer job for the same picture, or reserve credits for a new one. */
async function ensureLayerJob(
  client: SupabaseClient,
  variant: CarouselRenderVariant,
  slide: SeedreamCanvaSlide,
  workingUrl: string,
): Promise<string> {
  const { data, error } = await client
    .from('image_layer_decompositions')
    .select('id,status,created_at')
    .eq('source_kind', 'carousel_slide')
    .eq('source_variant_id', variant.id)
    .eq('source_slide_number', slide.position)
    .eq('source_image_url', workingUrl)
    .eq('size', 'auto')
    .is('prompt', null)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(`Saved layer jobs could not be read: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; status: string }>
  const reusable = rows.find((row) => !REFUNDED_JOB_STATUSES.has(row.status))
  if (reusable) return reusable.id
  if (!slide.publisherId) throw new Error('No operator is attached to this slide to pay for layers')
  const job = await queueSeedreamLayerJob(client, {
    publisherId: slide.publisherId,
    workspaceId: variant.clientWorkspaceId,
    sourceKind: 'carousel_slide',
    sourceVariantId: variant.id,
    sourceSlideNumber: slide.position,
    sourceImageUrl: workingUrl,
    size: 'auto',
    requestKey: stableSeedreamRequestKey(['seedream-canva-layers', variant.id, String(slide.position), workingUrl, String(rows.length)]),
  })
  return job.id
}

async function startPrepare(client: SupabaseClient, variant: CarouselRenderVariant, slide: SeedreamCanvaSlide): Promise<boolean> {
  const { position, runToken } = slide
  const workingUrl = slide.approvedFix?.imageUrl ?? slide.sourceImageUrl

  if (!slide.approvedFix && !slide.copyrightOverride) {
    const flags = await checkCarouselSlideCopyright({ image: await download(workingUrl), position })
    if (flags.length > 0) {
      await writeSlide(client, variant.id, runToken, position, (current) => ({
        ...current,
        status: 'flagged',
        copyrightFlags: flags,
        error: undefined,
      }))
      return false
    }
    const stillMine = await writeSlide(client, variant.id, runToken, position, (current) => ({
      ...current,
      status: 'layering',
      copyrightFlags: [],
    }))
    if (!stillMine) return false
  }

  let decompositionId: string
  try {
    decompositionId = await ensureLayerJob(client, variant, slide, workingUrl)
  } catch (error) {
    const failure = queueFailure(error)
    if (!failure) throw error
    await writeSlide(client, variant.id, runToken, position, (current) => ({ ...current, ...failure }))
    return false
  }
  return await writeSlide(client, variant.id, runToken, position, (current) => ({
    ...current,
    status: 'layering',
    decompositionId,
  }))
}

async function loadStoredCopy(client: SupabaseClient, variant: CarouselRenderVariant, position: number): Promise<SeedreamStoredCopyField[]> {
  const context = await loadHtmlCarouselContext(
    variant.runId,
    client,
    variant.clientWorkspaceId,
    { assetResolution: 'stored_only', semanticAssignmentSource: variant.renderMetadata },
  ).catch(() => null)
  if (!context || context.input.contentOutputId !== variant.contentOutputId) return []
  const slide = context.input.slides.find((candidate) => candidate.position === position)
  if (!slide) return []
  return [
    { field: 'headline', value: slide.headline },
    { field: 'body', value: slide.body ?? '' },
    { field: 'eyebrow', value: slide.eyebrow ?? '' },
    { field: 'dateLabel', value: slide.dateLabel ?? '' },
    { field: 'sourceLine', value: slide.sourceLine ?? '' },
    { field: 'attribution', value: slide.attribution ?? '' },
  ].filter((field) => field.value.trim().length > 0)
}

type LayerAssetRow = {
  z_index: number
  storage_bucket: string
  storage_path: string
  name: string | null
  description: string | null
  width: number
  height: number
  bounding_box_absolute: number[] | null
}

async function buildFromLayers(client: SupabaseClient, variant: CarouselRenderVariant, slide: SeedreamCanvaSlide, decompositionId: string) {
  const { position, runToken } = slide
  const { data, error } = await client
    .from('image_layer_assets')
    .select('z_index,storage_bucket,storage_path,name,description,width,height,bounding_box_absolute')
    .eq('decomposition_id', decompositionId)
    .order('z_index', { ascending: true })
  if (error) throw new Error(`Saved layers could not be read: ${error.message}`)
  const assets = (data ?? []) as LayerAssetRow[]
  const base = assets.find((asset) => asset.z_index === 0)
  if (!base) throw new Error('The saved layer bundle has no background')
  const canvas = { width: base.width, height: base.height }

  const layers = assets.flatMap((asset) => {
    if (asset.z_index === 0 || asset.bounding_box_absolute?.length !== 4) return []
    const [x1, y1, x2, y2] = asset.bounding_box_absolute.map((value) => Math.round(value))
    if (x2 - x1 < 1 || y2 - y1 < 1) return []
    return [{
      asset,
      zIndex: asset.z_index,
      name: asset.name ?? undefined,
      description: asset.description ?? undefined,
      box: [x1, y1, x2, y2] as [number, number, number, number],
    }]
  })

  // The slide Seedream split, and every saved layer: text layers are measured, and all of them are
  // stacked again to find a shade the layers above now cover.
  const original = await download(slide.approvedFix?.imageUrl ?? slide.sourceImageUrl)
  const layerBytes = new Map<number, Buffer>()
  for (const asset of [base, ...layers.map((layer) => layer.asset)]) {
    const { data: file, error: downloadError } = await client.storage
      .from(asset.storage_bucket)
      .download(asset.storage_path)
    if (downloadError || !file) throw new Error(`Saved layer ${asset.z_index} could not be downloaded`)
    layerBytes.set(asset.z_index, Buffer.from(await file.arrayBuffer()))
  }

  // Gemini only says which layers are plain lettering and how they look; the words come from the stored copy.
  const copy = await loadStoredCopy(client, variant, position)
  let analysis: SeedreamTextAnalysis | null = { specs: new Map(), keptAsImage: [] }
  if (copy.length > 0 && layers.length > 0) {
    analysis = await analyseSeedreamTextLayers({
      image: original,
      canvas,
      layers: layers.map(({ zIndex, name, description, box }) => ({ zIndex, name, description, box })),
    }).catch(() => null)
  }
  const bound = bindSeedreamTextToStoredCopy(analysis?.specs ?? new Map(), copy)
  // A layer that only redraws a coloured word of a bigger layer hands that layer its colour and is
  // dropped, so the highlight is part of the headline's own text instead of a picture printed on top.
  const folded = absorbSeedreamColorDuplicates(bound, analysis?.specs ?? new Map())
  const absorbed = folded.absorbed
  let specs = folded.specs
  // A second look at the lettering alone, because naming a typeface is the one thing the layer pass
  // above gets wrong often enough to shrink the text. Its silence leaves that pass's guess standing.
  if (specs.size > 0) {
    const fonts = await analyseSeedreamLayerFonts({
      image: original,
      canvas,
      layers: layers.flatMap((layer) => {
        const spec = specs.get(layer.zIndex)
        return spec
          ? [{ zIndex: layer.zIndex, box: layer.box, text: spec.lines.map((line) => joinSeedreamLineRuns(line)).join(' ') }]
          : []
      }),
    }).catch(() => new Map())
    specs = applySeedreamLayerFonts(specs, fonts)
  }
  const keptAsImage: SeedreamTextKeptAsImageReason[] = analysis
    ? [
      ...analysis.keptAsImage,
      ...[...analysis.specs.keys()]
        .filter((zIndex) => !specs.has(zIndex) && !absorbed.has(zIndex))
        .map(() => 'no_matching_copy' as const),
    ]
    : ['not_checked']

  // A leftover body fragment can match one box and replace the headline. When the stored
  // headline is not in the live text, keep the painted words in the picture.
  if (specs.size > 0 && !storedHeadlineIsCovered(specs, copy)) {
    specs = new Map()
    keptAsImage.push('no_matching_copy')
  }

  const text = new Map<number, {
    spec: SeedreamTextLayerSpec
    geometry: SeedreamTextGeometry
    shape?: SeedreamShapeSplit
    accents?: SeedreamAccentShape[]
  }>()
  for (const layer of layers) {
    const spec = specs.get(layer.zIndex)
    if (!spec) continue
    const raster = await rasterizeLayerIntoBox(layerBytes.get(layer.zIndex)!, layer.box)
    const shape = spec.onShape ? splitSeedreamShapeLayer({ ...raster, box: layer.box }) : null
    if (spec.onShape && !shape) {
      keptAsImage.push('text_on_shape')
      continue
    }
    // Rules, underlines and other blocks drawn into the same layer as the words. They are rebuilt
    // as Canva rectangles and wiped from the pixels, so they neither vanish nor skew the measuring.
    const accents = findSeedreamAccentShapes({
      ...raster,
      rgba: shape?.textRgba ?? raster.rgba,
      box: layer.box,
    })
    const geometry = measureSeedreamTextLayer({
      ...raster,
      rgba: accents?.textRgba ?? shape?.textRgba ?? raster.rgba,
      box: layer.box,
      ...(spec.inkBox ? { inkBox: spec.inkBox } : {}),
      canvas,
      lines: spec.lines.map((line) => joinSeedreamLineRuns(line)),
      align: spec.align,
    })
    if (geometry) {
      text.set(layer.zIndex, {
        spec,
        geometry,
        ...(shape ? { shape } : {}),
        ...(accents ? { accents: accents.shapes } : {}),
      })
    }
    else keptAsImage.push('not_measurable')
  }

  const pictureLayers = layers.map(({ zIndex, box }) => ({
    zIndex,
    bytes: layerBytes.get(zIndex)!,
    box,
    // An absorbed layer is never drawn again, so its lettering leaves the shade with the rest.
    editable: text.has(zIndex) || absorbed.has(zIndex),
  }))
  // ENG-929 — only when the stacked layers are missing a real chunk of the photograph.
  // Slides that already match are left on the normal text, shape, and image rules.
  const missingPhoto = await buildSeedreamMissingPhotoLayer({
    original,
    background: layerBytes.get(0)!,
    layers: pictureLayers,
    canvas,
    letterBoxes: [...text.values()].map(({ geometry }) => [
      Math.round(geometry.box.x * canvas.width),
      Math.round(geometry.box.y * canvas.height),
      Math.round((geometry.box.x + geometry.box.width) * canvas.width),
      Math.round((geometry.box.y + geometry.box.height) * canvas.height),
    ]),
  }).catch((error) => {
    console.error('seedream missing photo recovery failed', error)
    return null
  })
  const photoAbsorbed = new Set(missingPhoto?.absorbedZIndexes ?? [])
  // A missing shade only makes the Canva copy lighter than the slide; it never fails the slide.
  const shade = await buildSeedreamShadeLayer({
    original,
    background: layerBytes.get(0)!,
    layers: [
      ...pictureLayers.filter((layer) => !photoAbsorbed.has(layer.zIndex)),
      ...(missingPhoto
        ? [{
          bytes: Buffer.from(missingPhoto.src.replace(/^data:image\/png;base64,/, ''), 'base64'),
          box: missingPhoto.box,
          editable: false,
        }]
        : []),
    ],
    canvas,
  }).catch(() => null)

  const hidden = new Set([...absorbed, ...photoAbsorbed])
  const manifest = buildSeedreamCanvaManifest({
    position,
    sourceVariantId: variant.id,
    canvas: { ...canvas, background: '#ffffff' },
    baseUrl: seedreamLayerAssetSrc({ decompositionId, zIndex: 0, fit: null }),
    layers: layers.filter((layer) => !hidden.has(layer.zIndex)).map(({ zIndex, name, box }) => ({
      zIndex,
      name,
      box,
      url: seedreamLayerAssetSrc({ decompositionId, zIndex, fit: { width: box[2] - box[0], height: box[3] - box[1] } }),
    })),
    text,
    shade,
    missingPhoto,
  })
  await writeSlide(client, variant.id, runToken, position, (current) => ({
    ...current,
    status: 'ready',
    method: 'seedream',
    manifest,
    layerCount: layers.length - hidden.size + 1 + (missingPhoto ? 1 : 0),
    textLayerCount: text.size,
    textKeptAsImage: keptAsImage.length > 0 ? keptAsImage.slice(0, 64) : undefined,
    error: undefined,
    errorKind: undefined,
    errorDetail: undefined,
  }))
}

async function continuePrepare(client: SupabaseClient, variant: CarouselRenderVariant, slide: SeedreamCanvaSlide): Promise<boolean> {
  const { position, runToken, decompositionId } = slide
  if (!decompositionId) return false
  const { data, error } = await client
    .from('image_layer_decompositions')
    .select('id,status,error_message')
    .eq('id', decompositionId)
    .maybeSingle()
  if (error) throw new Error(`Layer job could not be read: ${error.message}`)
  if (!data) throw new Error('Layer job not found')
  const job = data as { status: string; error_message: string | null }
  if (WAITING_JOB_STATUSES.has(job.status)) return true
  if (job.status === 'ready') {
    await buildFromLayers(client, variant, slide, decompositionId)
    return false
  }
  if (job.status === 'provider_unknown') {
    await writeSlide(client, variant.id, runToken, position, (current) => ({
      ...current,
      status: 'provider_unknown',
      error: SEEDREAM_CANVA_UNKNOWN_MESSAGE,
      errorKind: undefined,
    }))
    return false
  }
  // failed or expired: the job released its reservation, so another attempt is safe.
  const detail = (job.error_message ?? job.status).slice(0, 1_000)
  await writeSlide(client, variant.id, runToken, position, (current) => (
    isSeedreamUnprocessableImage(detail)
      ? { ...current, status: 'failed', error: SEEDREAM_CANVA_UNPROCESSABLE_MESSAGE, errorKind: 'seedream_unprocessable', errorDetail: detail }
      : isSeedreamCopyrightRefusal(detail)
        ? { ...current, status: 'blocked', error: "Seedream blocked this slide for copyright but didn't say which part.", errorDetail: detail }
        : { ...current, status: 'failed', error: SEEDREAM_CANVA_UNEXPECTED_MESSAGE, errorKind: 'unexpected', errorDetail: detail }
  ))
  return false
}

function editRequestFor(slide: SeedreamCanvaSlide, reason: SeedreamCanvaFixReason) {
  return reason === 'unprocessable'
    ? { selection: WHOLE_SLIDE, instruction: buildLayerFriendlyRegeneratePrompt() }
    : buildCopyrightFixEdit(slide.copyrightFlags ?? [])
}

/** Reuse the matching billed edit for this slide, or reserve a credit for a new one. */
async function ensureEditJob(
  client: SupabaseClient,
  variant: CarouselRenderVariant,
  slide: SeedreamCanvaSlide,
  reason: SeedreamCanvaFixReason,
): Promise<string> {
  const { selection, instruction } = editRequestFor(slide, reason)
  const { data, error } = await client
    .from('seedream_image_edits')
    .select('id,status,created_at')
    .eq('source_kind', 'carousel_slide')
    .eq('source_variant_id', variant.id)
    .eq('source_slide_number', slide.position)
    .eq('instruction', instruction)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(`Saved edits could not be read: ${error.message}`)
  const rows = (data ?? []) as Array<{ id: string; status: string }>
  const rejected = new Set(slide.rejectedEditJobIds ?? [])
  const reusable = rows.find((row) => !REFUNDED_JOB_STATUSES.has(row.status) && !rejected.has(row.id))
  if (reusable) return reusable.id
  if (!slide.publisherId) throw new Error('No operator is attached to this slide to pay for the edit')
  const job = await queueCarouselSeedreamImageEdit({
    client,
    publisherId: slide.publisherId,
    workspaceId: variant.clientWorkspaceId,
    contentOutputId: variant.contentOutputId,
    sourceVariantId: variant.id,
    slideNumber: slide.position,
    instruction,
    selection,
    protectedAreas: [],
    requestKey: stableSeedreamRequestKey(['seedream-canva-edit', variant.id, String(slide.position), instruction, String(rows.length)]),
  })
  return String(job.id)
}

async function startFix(client: SupabaseClient, variant: CarouselRenderVariant, slide: SeedreamCanvaSlide, reason: SeedreamCanvaFixReason): Promise<boolean> {
  const { position, runToken } = slide
  let editJobId: string
  try {
    editJobId = await ensureEditJob(client, variant, slide, reason)
  } catch (error) {
    const failure = queueFailure(error)
    if (!failure) throw error
    await writeSlide(client, variant.id, runToken, position, (current) => ({ ...current, ...failure }))
    return false
  }
  return await writeSlide(client, variant.id, runToken, position, (current) => ({ ...current, editJobId }))
}

async function continueFix(client: SupabaseClient, variant: CarouselRenderVariant, slide: SeedreamCanvaSlide): Promise<boolean> {
  const { position, runToken, editJobId } = slide
  if (!editJobId) return false
  const reason = slide.fixReason ?? 'copyright'
  const { data, error } = await client
    .from('seedream_image_edits')
    .select('id,status,result_variant_id,error_message')
    .eq('id', editJobId)
    .maybeSingle()
  if (error) throw new Error(`Edit job could not be read: ${error.message}`)
  if (!data) throw new Error('Edit job not found')
  const job = data as { status: string; result_variant_id: string | null; error_message: string | null }
  if (WAITING_JOB_STATUSES.has(job.status)) return true
  if (job.status === 'provider_unknown') {
    await writeSlide(client, variant.id, runToken, position, (current) => ({
      ...current,
      status: 'provider_unknown',
      error: SEEDREAM_CANVA_UNKNOWN_MESSAGE,
      errorKind: undefined,
    }))
    return false
  }
  if (job.status !== 'ready') {
    const detail = (job.error_message ?? job.status).slice(0, 1_000)
    await writeSlide(client, variant.id, runToken, position, (current) => (
      isSeedreamCopyrightRefusal(detail)
        ? {
            ...current,
            status: 'blocked',
            errorDetail: detail,
            // ENG-2027 — the redraw went on to GPT Image 2.5 Flare and Nano Banana Pro; say "the image
            // AIs" only when they declined too.
            error: detail.startsWith(ALL_EDITORS_REFUSED_PREFIX)
              ? (reason === 'unprocessable'
                  ? 'The image AIs blocked the redraw for copyright. Edit the slide by hand in Canva.'
                  : 'The image AIs also blocked the automatic fix for copyright. Edit the slide by hand in Canva.')
              : (reason === 'unprocessable'
                  ? 'Seedream blocked the redraw for copyright, and the backup image AIs could not be reached. Try again in a few minutes.'
                  : 'Seedream also blocked the automatic fix for copyright, and the backup image AIs could not be reached. Try again in a few minutes.'),
          }
        : { ...current, status: 'failed', error: SEEDREAM_CANVA_UNEXPECTED_MESSAGE, errorKind: 'unexpected', errorDetail: detail }
    ))
    return false
  }
  if (!job.result_variant_id) throw new Error('The finished edit has no saved result')
  const result = await loadVariant(client, job.result_variant_id)
  const imageUrl = result.imageUrls[position - 1]
  if (!imageUrl) throw new Error('The finished edit has no image for this slide')
  const flags = slide.copyrightFlags ?? []
  await writeSlide(client, variant.id, runToken, position, (current) => ({
    ...current,
    status: 'fix_review',
    pendingFix: {
      imageUrl,
      beforeImageUrl: slide.sourceImageUrl,
      reason,
      changes: reason === 'unprocessable'
        ? ['Redrew the picture with clearer, separate parts so Seedream can split it into layers']
        : flags.length > 0
          ? flags.map((flag) => flag.label)
          : ["Artwork Seedream considered copyrighted (it didn't say which part)"],
    },
    error: undefined,
    errorKind: undefined,
  }))
  return false
}

async function runScan(client: SupabaseClient, variant: CarouselRenderVariant, slide: SeedreamCanvaSlide) {
  const context = await loadHtmlCarouselContext(
    variant.runId,
    client,
    variant.clientWorkspaceId,
    { assetResolution: 'stored_only', semanticAssignmentSource: variant.renderMetadata },
  )
  if (!context || context.input.contentOutputId !== variant.contentOutputId) {
    throw new Error('Carousel export context is unavailable')
  }
  const inputSlide = context.input.slides.find((candidate) => candidate.position === slide.position)
  if (!inputSlide) throw new Error('This slide is not part of the carousel copy')
  const ocr = createLazyCarouselOcrSession()
  try {
    const result = await reconstructEditableCarouselSlide({
      client,
      variant,
      context,
      slide: inputSlide,
      ocrWorker: ocr.worker,
      fonts: { condensed: null },
      sourceImageUrl: slide.sourceImageUrl,
    })
    if (!result.manifest) {
      throw new Error(result.reasonCodes.at(-1) ?? 'The GPT Image 2.5 Flare scan could not rebuild this slide')
    }
    await writeSlide(client, variant.id, slide.runToken, slide.position, (current) => ({
      ...current,
      status: 'ready',
      method: 'gpt_image_2',
      manifest: result.manifest,
      layerCount: result.manifest!.elements.length,
      textLayerCount: result.manifest!.elements.filter((element) => element.type === 'text').length,
      textKeptAsImage: undefined,
      error: undefined,
    }))
  } finally {
    await ocr.terminate().catch(() => undefined)
  }
}

async function loadOwnSlide(params: RunParams) {
  const variant = await loadVariant(params.client, params.variantId)
  const slide = readSeedreamCanvaState(variant.renderMetadata).slides
    .find((candidate) => candidate.position === params.position)
  return slide && slide.runToken === params.runToken ? { variant, slide } : null
}

/**
 * Seedream work itself runs in the billed ENG-450 jobs, which own unknown-outcome handling. What
 * can fail here is our own reading and writing, which never charges, so trying again is safe.
 */
async function markUnexpected(params: RunParams, error: unknown) {
  await writeSlide(params.client, params.variantId, params.runToken, params.position, (current) => ({
    ...current,
    status: 'failed',
    error: SEEDREAM_CANVA_UNEXPECTED_MESSAGE,
    errorKind: 'unexpected',
    errorDetail: safeError(error),
  })).catch(() => undefined)
}

/** Starts the step. Returns true while a billed Seedream job is still running for the slide. */
export async function startSeedreamCanvaSlide(params: RunParams & { action: SeedreamCanvaSlideAction }): Promise<boolean> {
  try {
    const loaded = await loadOwnSlide(params)
    if (!loaded) return false
    const { variant, slide } = loaded
    if (params.action === 'fix') return await startFix(params.client, variant, slide, 'copyright')
    if (params.action === 'regenerate') return await startFix(params.client, variant, slide, 'unprocessable')
    if (params.action === 'scan') {
      await runScan(params.client, variant, slide)
      return false
    }
    return await startPrepare(params.client, variant, slide)
  } catch (error) {
    await markUnexpected(params, error)
    return false
  }
}

/** Checks the slide's billed job once. Returns true while it is still running. */
export async function continueSeedreamCanvaSlide(params: RunParams): Promise<boolean> {
  try {
    const loaded = await loadOwnSlide(params)
    if (!loaded) return false
    const { variant, slide } = loaded
    let waiting = false
    if (slide.status === 'layering') waiting = await continuePrepare(params.client, variant, slide)
    else if (slide.status === 'fixing') waiting = await continueFix(params.client, variant, slide)
    // Only while the job is still running: a finished check has already written the slide's result.
    if (waiting) await touchSlideHeartbeat(params.client, params.variantId, params.runToken, params.position)
    return waiting
  } catch (error) {
    await markUnexpected(params, error)
    return false
  }
}
