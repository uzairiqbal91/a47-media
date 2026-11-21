import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { queueCarouselSlideLayerJob, type SeedreamLayerJobStatus } from '@/lib/ai/seedream-layer-jobs'
import { safeFetch } from '@/lib/net/safe-fetch'
import { mcImageObjectOf } from '@/lib/storage/mc-image-object'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import { downloadMcImage } from '@/lib/storage/stored-picture-fetch'
import { applySeedreamCarouselEdit, backToReview } from './apply-seedream-carousel-edit'
import { completeCarouselRenderVariant, createCarouselRenderVariant, selectCarouselRenderVariant, type CarouselRenderVariant } from './carousel-render-variants'
import { composeSlideLayerEdits } from './compose-slide-layer-edits'
import { loadSlideEditSource, uploadSwappedSlide } from './edit-seedream-carousel-variant'
import { withoutEditedSlideRecords } from './edited-slide-records'
import { stableSeedreamRequestKey } from './run-seedream-canva-slide'
import { EDIT_VISIBLE_CHANGE_KEY, type SlideEditApply } from './slide-edit-card'
import {
  checkSlideLayerEdits,
  classifySlideLayers,
  readSlideLayerEditRecord,
  slideBoxSchema,
  SLIDE_LAYER_EDITS_KEY,
  SLIDE_LAYERS_RENDERER,
  slideLayersQaSnapshot,
  type ClassifiedSlideLayer,
  type SlideBox,
  type SlideLayerEdit,
  type SlideLayerEditRecord,
} from './slide-layer-edits'
import { readVariantCanvas, type VariantCanvas } from './variant-canvas'

/**
 * ENG-2237 — the server side of the on-slide editor: find or start the slide's split, hand the editor its layers, and
 * save an edit as a new version with only that slide swapped (put in use like a Seedream edit: the shared slide-change
 * hold, published pieces refused, stacked on a newer version when this slide is unchanged there).
 */

const SIGNED_URL_SECONDS = 15 * 60
const PROMPT_VERSION = 'slide-layers-v1'
/** A split that returned its hold: a person may start another. */
const SPENT_STATUSES = new Set<SeedreamLayerJobStatus>(['failed', 'expired'])

export type SlideLayerSplitState =
  | { state: 'none' }
  | { state: 'working'; decompositionId: string; status: SeedreamLayerJobStatus }
  | { state: 'unknown'; decompositionId: string }
  | { state: 'failed'; decompositionId: string; refunded: boolean; message: string | null }
  | { state: 'ready'; decompositionId: string }
  /** The slide shows an earlier on-slide edit whose layers are no longer available: it can only be changed by Fix slides. */
  | { state: 'gone' }

export interface SlideLayerEditorLayer extends ClassifiedSlideLayer {
  url: string
}

export interface SlideLayerEditorView {
  canvas: VariantCanvas
  /** The picture the editor starts from: the painted slide, also when the slide shows an earlier on-slide edit. */
  originalUrl: string
  slideUrl: string
  published: boolean
  split: SlideLayerSplitState
  layers: SlideLayerEditorLayer[]
  /** The edits saved last time, when the slide still shows them. */
  edits: SlideLayerEdit[]
  /** The colour the painter used for highlighted words on this slide, when one stands out. */
  accentColor: string | null
  expiresAt: string | null
}

interface DecompositionRow {
  id: string
  status: SeedreamLayerJobStatus
  workspace_id: string | null
  source_image_url: string | null
  error_message: string | null
}

interface AssetRow {
  id: string
  kind: 'base' | 'layer'
  z_index: number
  name: string | null
  description: string | null
  storage_bucket: string
  storage_path: string
  bounding_box_normalized: number[] | null
}

async function readPublished(client: SupabaseClient, contentOutputId: string): Promise<boolean> {
  const { data, error } = await client.from('content_outputs').select('review_status').eq('id', contentOutputId).maybeSingle()
  if (error || !data) throw new Error('The piece could not be read.')
  return (data as { review_status?: string | null }).review_status === 'published'
}

function slideLogoBox(renderMetadata: Record<string, unknown>, position: number): SlideBox | null {
  const slides = Array.isArray(renderMetadata.slides) ? renderMetadata.slides : []
  const slide = slides.find((entry) => (entry as { position?: unknown } | null)?.position === position) as { logo_stamp?: { box?: unknown } } | undefined
  const parsed = slideBoxSchema.safeParse(slide?.logo_stamp?.box)
  return parsed.success ? parsed.data : null
}

/** The splits of this picture, newest first (shared with the Canva export: same picture, auto size, no prompt). */
async function splitsOf(client: SupabaseClient, workspaceId: string, imageUrl: string): Promise<DecompositionRow[]> {
  const { data, error } = await client
    .from('image_layer_decompositions')
    .select('id,status,workspace_id,source_image_url,error_message')
    .eq('source_kind', 'carousel_slide')
    .eq('workspace_id', workspaceId)
    .eq('source_image_url', imageUrl)
    .eq('size', 'auto')
    .is('prompt', null)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(`Saved layer splits could not be read: ${error.message}`)
  return (data ?? []) as DecompositionRow[]
}

async function splitById(client: SupabaseClient, workspaceId: string, id: string): Promise<DecompositionRow | null> {
  const { data, error } = await client
    .from('image_layer_decompositions')
    .select('id,status,workspace_id,source_image_url,error_message')
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`The saved layer split could not be read: ${error.message}`)
  return (data as DecompositionRow | null) ?? null
}

async function refunded(client: SupabaseClient, decompositionId: string): Promise<boolean> {
  const { data } = await client.from('image_layer_billing').select('status,credits_charged').eq('decomposition_id', decompositionId).maybeSingle()
  const billing = data as { status?: string; credits_charged?: number | null } | null
  return billing?.status === 'released'
}

async function splitState(client: SupabaseClient, row: DecompositionRow | null): Promise<SlideLayerSplitState> {
  if (!row) return { state: 'none' }
  if (row.status === 'ready') return { state: 'ready', decompositionId: row.id }
  if (row.status === 'provider_unknown') return { state: 'unknown', decompositionId: row.id }
  if (SPENT_STATUSES.has(row.status)) return { state: 'failed', decompositionId: row.id, refunded: await refunded(client, row.id), message: row.error_message }
  return { state: 'working', decompositionId: row.id, status: row.status }
}

/** Where the editor starts: the painted original, the split to use, and the edits saved on this slide. */
async function resolveSlide(client: SupabaseClient, source: CarouselRenderVariant, workspaceId: string, position: number) {
  const slideUrl = source.imageUrls[position - 1]
  if (!slideUrl) throw new SlideLayerEditorError(404, `Slide ${position} has no picture.`)
  const record = readSlideLayerEditRecord(source.renderMetadata, position, slideUrl)
  if (record) {
    return { slideUrl, record, originalUrl: record.original_url, logoBox: record.logo_box, split: await splitById(client, workspaceId, record.decomposition_id) }
  }
  const splits = await splitsOf(client, workspaceId, slideUrl)
  return {
    slideUrl,
    record: null,
    originalUrl: slideUrl,
    logoBox: slideLogoBox(source.renderMetadata, position),
    split: splits.find((row) => !SPENT_STATUSES.has(row.status)) ?? splits[0] ?? null,
    // A new split's request key names the newest earlier one, so a new try is never the old failed job (the list is
    // capped at 20, and a count stopped changing after 20 tries).
    newestSplitId: splits[0]?.id ?? 'none',
  }
}

async function readAssets(client: SupabaseClient, decompositionId: string): Promise<AssetRow[]> {
  const { data, error } = await client
    .from('image_layer_assets')
    .select('id,kind,z_index,name,description,storage_bucket,storage_path,bounding_box_normalized')
    .eq('decomposition_id', decompositionId)
    .order('z_index', { ascending: true })
  if (error) throw new Error(`Saved layers could not be read: ${error.message}`)
  return (data ?? []) as AssetRow[]
}

function classify(assets: AssetRow[], logoBox: SlideBox | null): ClassifiedSlideLayer[] {
  return classifySlideLayers(assets.map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    zIndex: asset.z_index,
    name: asset.name,
    description: asset.description,
    boxPermille: asset.bounding_box_normalized,
  })), logoBox)
}

async function downloadAsset(client: SupabaseClient, asset: AssetRow): Promise<Buffer> {
  const { data, error } = await client.storage.from(asset.storage_bucket).download(asset.storage_path)
  if (error || !data) throw new Error(`A saved layer could not be read: ${error?.message ?? 'missing file'}`)
  return Buffer.from(await data.arrayBuffer())
}

/** A slide picture's bytes: our own stored pictures through storage (the bucket may be private), others by link. */
async function downloadPicture(client: SupabaseClient, url: string): Promise<Buffer> {
  const object = mcImageObjectOf(url)
  if (object) {
    const stored = await downloadMcImage(object, { client, timeoutMs: 30_000 })
    if (!stored) throw new Error('The slide picture could not be read from storage.')
    return stored.bytes
  }
  const response = await safeFetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`The slide picture could not be read (${response.status}).`)
  return Buffer.from(await response.arrayBuffer())
}

/** The most common strongly coloured ink across the slide's lettering: the template's highlight colour. */
async function accentOf(pngs: Buffer[]): Promise<string | null> {
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>()
  for (const png of pngs) {
    const { data, info } = await sharp(png).ensureAlpha().resize({ width: 400, withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true })
    for (let index = 0; index < data.length; index += info.channels * 2) {
      if (data[index + 3] < 200) continue
      const [r, g, b] = [data[index], data[index + 1], data[index + 2]]
      const max = Math.max(r, g, b)
      if (max < 90 || (max - Math.min(r, g, b)) / max < 0.45) continue
      const key = `${r >> 5}-${g >> 5}-${b >> 5}`
      const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 }
      bucket.n += 1; bucket.r += r; bucket.g += g; bucket.b += b
      buckets.set(key, bucket)
    }
  }
  const top = [...buckets.values()].sort((left, right) => right.n - left.n)[0]
  if (!top || top.n < 30) return null
  return `#${[top.r, top.g, top.b].map((sum) => Math.round(sum / top.n).toString(16).padStart(2, '0')).join('')}`
}

export async function loadSlideLayerEditor(params: {
  client: SupabaseClient
  workspaceId: string
  contentOutputId: string
  variantId: string
  position: number
}): Promise<SlideLayerEditorView> {
  const source = await loadSlideEditSource({ ...params, sourceVariantId: params.variantId })
  const [published, slide] = await Promise.all([
    readPublished(params.client, params.contentOutputId),
    resolveSlide(params.client, source, params.workspaceId, params.position),
  ])
  const found = await splitState(params.client, slide.split)
  const split: SlideLayerSplitState = slide.record && (found.state === 'none' || found.state === 'failed') ? { state: 'gone' } : found
  const view: SlideLayerEditorView = {
    canvas: readVariantCanvas(source.renderMetadata),
    originalUrl: slide.originalUrl,
    slideUrl: slide.slideUrl,
    published,
    split,
    layers: [],
    edits: slide.record?.edits ?? [],
    accentColor: null,
    expiresAt: null,
  }
  // The stored links point into a bucket that may be private: the browser gets short-lived signed ones.
  const signed = await signDisplayLinks(params.client, { originalUrl: view.originalUrl, slideUrl: view.slideUrl }, { runIds: [source.runId] })
  view.originalUrl = signed.originalUrl
  view.slideUrl = signed.slideUrl
  if (split.state !== 'ready') return view
  const assets = await readAssets(params.client, split.decompositionId)
  const classified = classify(assets, slide.logoBox)
  const byId = new Map(assets.map((asset) => [asset.id, asset]))
  view.layers = await Promise.all(classified.map(async (layer) => {
    const asset = byId.get(layer.id)!
    const { data, error } = await params.client.storage.from(asset.storage_bucket).createSignedUrl(asset.storage_path, SIGNED_URL_SECONDS)
    if (error || !data?.signedUrl) throw new Error('A saved layer could not be opened.')
    return { ...layer, url: data.signedUrl }
  }))
  const textAssets = classified.filter((layer) => layer.role === 'text').map((layer) => byId.get(layer.id)!)
  // Optional: a layer that cannot be read only means no highlight colour is offered, never that the slide won't open.
  view.accentColor = await Promise.all(textAssets.map((asset) => downloadAsset(params.client, asset))).then(accentOf).catch(() => null)
  view.expiresAt = new Date(Date.now() + SIGNED_URL_SECONDS * 1_000).toISOString()
  return view
}

/** Starts the slide's split (the paid step), or returns the one already made or running for this picture. */
export async function startSlideLayerSplit(params: {
  client: SupabaseClient
  userId: string
  workspaceId: string
  contentOutputId: string
  variantId: string
  position: number
}): Promise<SlideLayerSplitState> {
  const source = await loadSlideEditSource({ ...params, sourceVariantId: params.variantId })
  if (await readPublished(params.client, params.contentOutputId)) throw new SlideLayerEditorError(409, 'This piece is published, so its slides cannot be changed.')
  const slide = await resolveSlide(params.client, source, params.workspaceId, params.position)
  const current = await splitState(params.client, slide.split)
  if (slide.record && (current.state === 'none' || current.state === 'failed')) return { state: 'gone' }
  if (current.state !== 'none' && current.state !== 'failed') return current
  const job = await queueCarouselSlideLayerJob({
    client: params.client,
    publisherId: params.userId,
    workspaceId: params.workspaceId,
    contentOutputId: params.contentOutputId,
    sourceVariantId: params.variantId,
    slideNumber: params.position,
    size: 'auto',
    requestKey: stableSeedreamRequestKey(['slide-layer-editor', slide.slideUrl, slide.newestSplitId ?? 'none']),
  })
  return splitState(params.client, { id: job.id, status: job.status, workspace_id: params.workspaceId, source_image_url: slide.slideUrl, error_message: null })
}

export class SlideLayerEditorError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export interface SlideLayerSaveResult {
  outcome: SlideEditApply
  variantId: string
  imageUrl: string
  /** The version showing before this one was put in use: Undo selects it again. */
  previousVariantId: string | null
}

/** Saves an on-slide edit: a new version with only this slide swapped, then put in use. Replays return the same. */
export async function saveSlideLayerEdits(params: {
  client: SupabaseClient
  userId: string
  workspaceId: string
  contentOutputId: string
  variantId: string
  position: number
  saveId: string
  edits: SlideLayerEdit[]
}): Promise<SlideLayerSaveResult> {
  if (await readPublished(params.client, params.contentOutputId)) throw new SlideLayerEditorError(409, 'This piece is published, so its slides cannot be changed.')
  const source = await loadSlideEditSource({ ...params, sourceVariantId: params.variantId })
  const slideIndex = params.position - 1
  // Checked before anything is saved: a refused edit leaves no version behind.
  const slide = await resolveSlide(params.client, source, params.workspaceId, params.position)
  const split = slide.split
  if (!split || split.status !== 'ready' || split.source_image_url !== slide.originalUrl) {
    throw new SlideLayerEditorError(409, 'This slide is not ready to edit yet. Open it again in a moment.')
  }
  const assets = await readAssets(params.client, split.id)
  const classified = classify(assets, slide.logoBox)
  const checked = checkSlideLayerEdits(params.edits, classified)
  if (!checked.ok) throw new SlideLayerEditorError(400, checked.error)
  if (checked.changed.length === 0 && !slide.record) throw new SlideLayerEditorError(400, 'Nothing was changed on this slide.')
  const resultVariantId = stableSeedreamRequestKey(['slide-layer-save', params.saveId])
  const variant = await createCarouselRenderVariant({
    client: params.client,
    id: resultVariantId,
    contentOutputId: params.contentOutputId,
    runId: source.runId,
    clientWorkspaceId: params.workspaceId,
    method: 'ai_reference',
    promptVersion: PROMPT_VERSION,
  })
  const replay = variant.status === 'needs_review' && variant.renderMetadata.slide_layer_save_id === params.saveId
  if (!replay) {
    try {
      const base = assets.find((asset) => asset.kind === 'base')
      if (!base) throw new Error('The saved layers have no background.')
      const byId = new Map(classified.map((layer) => [layer.id, layer]))
      // Every layer, not only the changed ones: an unchanged part that overlapped a moved one is drawn back.
      const [original, basePng, layerPngs] = await Promise.all([
        downloadPicture(params.client, slide.originalUrl),
        downloadAsset(params.client, base),
        Promise.all(assets.filter((asset) => asset.kind !== 'base' && byId.has(asset.id)).map(async (asset) => [asset.id, await downloadAsset(params.client, asset)] as const)),
      ])
      const canvas = readVariantCanvas(source.renderMetadata)
      const png = await composeSlideLayerEdits({
        original,
        base: basePng,
        layers: new Map(layerPngs.map(([id, layerPng]) => [id, { png: layerPng, box: byId.get(id)!.box, zIndex: byId.get(id)!.zIndex }])),
        edits: checked.changed,
        canvas,
      })
      const imageUrls = await uploadSwappedSlide({ client: params.client, source, variantId: variant.id, slideIndex, png })
      const cleared = withoutEditedSlideRecords(source.renderMetadata, params.position)
      const record: SlideLayerEditRecord = {
        original_url: slide.originalUrl,
        decomposition_id: split.id,
        result_url: imageUrls[slideIndex],
        logo_box: slide.logoBox,
        edits: checked.changed,
        saved_at: new Date().toISOString(),
      }
      const priorEdits = (cleared[SLIDE_LAYER_EDITS_KEY] ?? source.renderMetadata[SLIDE_LAYER_EDITS_KEY]) as Record<string, unknown> | undefined
      await completeCarouselRenderVariant({
        client: params.client,
        variantId: variant.id,
        status: 'needs_review',
        imageUrls,
        model: SLIDE_LAYERS_RENDERER,
        qaSnapshot: slideLayersQaSnapshot(source.qaSnapshot, imageUrls, slideIndex),
        renderMetadata: {
          ...source.renderMetadata,
          ...cleared,
          [SLIDE_LAYER_EDITS_KEY]: { ...(priorEdits ?? {}), [String(params.position)]: record },
          slide_change_claim: null,
          edit_apply: null,
          stacked_from_variant_id: null,
          no_photo_claim: null,
          // An earlier Seedream picture edit's record describes THAT edit: inherited, its "no visible change" check
          // and its instruction were read as this save's.
          [EDIT_VISIBLE_CHANGE_KEY]: null,
          seedream_edit_id: null,
          selection: null,
          protected_areas: null,
          instruction: null,
          model_id: null,
          fell_back_from: null,
          renderer: SLIDE_LAYERS_RENDERER,
          version: 1,
          parent_variant_id: source.id,
          slide_layer_save_id: params.saveId,
          edited_slide_index: slideIndex,
          model: SLIDE_LAYERS_RENDERER,
          prompt_version: PROMPT_VERSION,
          flattened_output: true,
        },
      })
    } catch (error) {
      await completeCarouselRenderVariant({
        client: params.client,
        variantId: variant.id,
        status: 'failed',
        imageUrls: source.imageUrls,
        model: SLIDE_LAYERS_RENDERER,
        qaSnapshot: { version: 1, status: 'failed', renderedCount: 0, expectedCount: 1, reasonCodes: ['slide_layers_edit_failed'], safeSummary: 'The on-slide edit was not saved; the carousel was not changed.' },
        renderMetadata: { renderer: SLIDE_LAYERS_RENDERER, parent_variant_id: source.id, edited_slide_index: slideIndex, slide_layer_save_id: params.saveId, error: error instanceof Error ? error.message : String(error) },
      }).catch(() => undefined)
      throw error
    }
  }
  const outcome = await applySeedreamCarouselEdit(params.client, { editId: params.saveId, resultVariantId: variant.id, actorUserId: params.userId })
  const shownId = outcome.status === 'applied' ? outcome.variant_id : variant.id
  const { data } = await params.client.from('content_render_variants').select('image_urls,render_metadata').eq('id', shownId).maybeSingle()
  const row = data as { image_urls?: unknown; render_metadata?: { parent_variant_id?: unknown } | null } | null
  const urls = Array.isArray(row?.image_urls) ? row.image_urls as string[] : []
  const parent = row?.render_metadata?.parent_variant_id
  const shown = await signDisplayLinks(params.client, { imageUrl: urls[slideIndex] ?? '' }, { runIds: [source.runId] })
  return {
    outcome,
    variantId: shownId,
    imageUrl: shown.imageUrl,
    previousVariantId: outcome.status === 'applied' && typeof parent === 'string' ? parent : null,
  }
}

/**
 * Undo after a save: the version showing before it is put back, and a piece that was in review stays in review
 * (selecting a version resets a piece to draft). A published piece is never changed.
 */
export async function undoSlideLayerEdit(params: {
  client: SupabaseClient
  userId: string
  workspaceId: string
  contentOutputId: string
  toVariantId: string
  /** The version the save put in use: Undo only replaces that one, never a change made after it. */
  fromVariantId: string
}): Promise<void> {
  const { data: piece, error } = await params.client.from('content_outputs').select('review_status').eq('id', params.contentOutputId).maybeSingle()
  if (error || !piece) throw new Error('The piece could not be read.')
  const before = (piece as { review_status?: string | null }).review_status ?? null
  if (before === 'published') throw new SlideLayerEditorError(409, 'This piece is published, so its slides cannot be changed.')
  // Review — another edit, fix or repaint put in use after this save (or holding the carousel now) would be undone
  // with it: Undo is refused then.
  const { data: showing, error: showingError } = await params.client.from('content_render_variants').select('id,render_metadata')
    .eq('content_output_id', params.contentOutputId).eq('is_selected', true).maybeSingle()
  if (showingError) throw new Error(`The version showing could not be read: ${showingError.message}`)
  const shown = showing as { id?: string; render_metadata?: Record<string, unknown> | null } | null
  if (!shown || shown.id !== params.fromVariantId) {
    throw new SlideLayerEditorError(409, 'The carousel changed after your save, so Undo would remove that change too. Pick a version from the versions list instead.')
  }
  const claim = shown.render_metadata?.slide_change_claim as { expires_at?: unknown } | null | undefined
  if (claim && typeof claim.expires_at === 'string' && Date.parse(claim.expires_at) > Date.now()) {
    throw new SlideLayerEditorError(409, 'Another change to this carousel is being made right now. Try Undo again in a minute.')
  }
  const { data: target, error: targetError } = await params.client.from('content_render_variants').select('id')
    .eq('id', params.toVariantId)
    .eq('content_output_id', params.contentOutputId)
    .eq('client_workspace_id', params.workspaceId)
    .eq('method', 'ai_reference')
    .in('status', ['pass', 'needs_review'])
    .maybeSingle()
  if (targetError) throw new Error(`The earlier version could not be read: ${targetError.message}`)
  if (!target) throw new SlideLayerEditorError(404, 'The earlier version is no longer available.')
  await selectCarouselRenderVariant({ client: params.client, variantId: params.toVariantId, contentOutputId: params.contentOutputId, actorUserId: params.userId })
  await backToReview(params.client, params.contentOutputId, before)
}
