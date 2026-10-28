/**
 * ENG-1760 — what a round's full spread needs (Andre, 28 Oct): the example's own colours and the
 * catalog faces closest to its type, for A and B; the brand's usual layout, for D and E. Read once,
 * when the round is planned. Every part is best effort: a part that cannot be read leaves those
 * sets on the brand's colours, type or a plain layout, as before.
 */
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { cropText, findTextOnPicture, loadSheetFaces, rankFaces, renderSpecimenSheet, sheetWords, type FontRole } from '@/lib/brand/font-finder'
import { readingFromReference, type ReadingSlide } from '@/lib/brand/style-generation-plan'
import { blankExamplePng, greyReferencePng, measureExamplePage } from '@/lib/brand/style-generation-logo'
import { measureCoverColours } from '@/lib/brand/style-set-video-cover'
import { analyseReferenceSlide } from '@/lib/content/eval/carousel-reference-analysis'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

const TEXT_ROLES = new Set(['headline', 'body', 'footer', 'pill'])
const PHOTO_ROLES = new Set(['media', 'figure', 'screenshot', 'photo'])

/** The cover's headline box: the part read as the headline, else its biggest block of text. */
export function headlineBoxOf(slide: ReadingSlide | undefined) {
  const texts = slide?.parts.filter((part) => TEXT_ROLES.has(part.role)) ?? []
  return (texts.find((part) => part.role === 'headline')
    ?? [...texts].sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)[0])?.box ?? null
}

const hex = (rgb: number[]) => `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`
const saturation = ([r, g, b]: number[]) => {
  const max = Math.max(r!, g!, b!)
  return max === 0 ? 0 : (max - Math.min(r!, g!, b!)) / max
}
const distance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)
const rgbOf = (value: string) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))

/**
 * The example's highlight: its most saturated colour that fills a visible share of the cover and is
 * neither the page nor the words. Null for a cover in greys (most editorial covers): B and A then
 * take the brand's highlight.
 */
export async function exampleAccentOf(png: Buffer, page: string, words: string | null, photos: Array<{ x: number; y: number; width: number; height: number }> = []): Promise<string | null> {
  // The cover's pictures are painted over in the page colour first: a sky or a shirt is not a highlight.
  const meta = await sharp(png).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  const cover = photos.length && W && H
    ? Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${photos.map((box) => `<rect x="${Math.floor(box.x * W)}" y="${Math.floor(box.y * H)}" width="${Math.ceil(box.width * W)}" height="${Math.ceil(box.height * H)}" fill="${page}"/>`).join('')}</svg>`)
    : null
  const flat = cover ? await sharp(png).composite([{ input: cover, top: 0, left: 0 }]).png().toBuffer() : png
  const { data, info } = await sharp(flat).resize(160, 160, { fit: 'inside' }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const bins = new Map<string, { n: number; sum: number[] }>()
  for (let i = 0; i < data.length; i += info.channels) {
    const rgb = [data[i]!, data[i + 1]!, data[i + 2]!]
    const key = rgb.map((v) => v >> 5).join(',')
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] }
    bin.n += 1
    for (let k = 0; k < 3; k++) bin.sum[k]! += rgb[k]!
    bins.set(key, bin)
  }
  const total = info.width * info.height
  const avoid = [page, words].filter((value): value is string => Boolean(value)).map(rgbOf)
  const candidates = [...bins.values()]
    .filter((bin) => bin.n / total >= 0.01)
    .map((bin) => bin.sum.map((v) => v / bin.n))
    .filter((rgb) => saturation(rgb) >= 0.45 && Math.max(...rgb) > 90 && avoid.every((other) => distance(rgb, other) > 60))
    .sort((a, b) => saturation(b) - saturation(a))
  return candidates[0] ? hex(candidates[0]) : null
}

/** The example cover's own colours: the words' colour on its page, and its highlight. */
export async function exampleColoursOf(png: Buffer, cover: ReadingSlide | undefined): Promise<{ text: string | null; accent: string | null }> {
  const page = (await measureExamplePage(png)).background
  const box = headlineBoxOf(cover)
  const measured = box ? await measureCoverColours(png, box) : null
  const text = measured?.text ?? null
  const photos = (cover?.parts ?? []).filter((part) => PHOTO_ROLES.has(part.role)).map((part) => part.box)
  return { text, accent: await exampleAccentOf(png, page, text, photos) }
}

export type ExampleFonts = { heading: { catalogId: string; family: string } | null; body: { catalogId: string; family: string } | null }

/** The catalog faces closest to the example cover's headline and body type, by the font finder. */
export async function exampleFontsOf(
  service: SupabaseClient,
  input: { png: Buffer; workspaceId: string; brandKitId: string; attribution?: CostAttribution },
): Promise<ExampleFonts> {
  const found = await findTextOnPicture(input.png, input.attribution)
  const out: ExampleFonts = { heading: null, body: null }
  for (const role of ['heading', 'body'] as FontRole[]) {
    const line = found[role]
    if (!line) continue
    // Catalog faces only: a set's spec names catalog ids, and the example is someone else's post.
    const faces = (await loadSheetFaces(service, { workspaceId: input.workspaceId, brandKitId: input.brandKitId, role })).filter((face) => face.kind === 'catalog')
    const sheet = await renderSpecimenSheet(faces, sheetWords(line.text))
    if (sheet.order.length < 3) continue
    const best = (await rankFaces(await cropText(input.png, line.box), sheet, input.attribution))[0]
    if (best) out[role] = { catalogId: best.fontId, family: best.family }
  }
  return out
}

export type BrandLayout = { layout: ReadingSlide[]; refPaths: string[]; keep: string[] }

/**
 * The brand's usual layout: the slides of the style it chose (Brand Setup › Styles), read as the
 * example is read, blanked and greyed for the painter. Null when the brand has no chosen style, or
 * when it is the example itself.
 */
export async function brandLayoutOf(
  service: SupabaseClient,
  input: { workspaceId: string; brandKitId: string; roundId: string; exampleAssetIds: string[]; brandColours: string[]; onCost?: (usd: number) => void },
): Promise<BrandLayout | null> {
  const { data: kit } = await service.from('brand_kits').select('visual_identity').eq('id', input.brandKitId).eq('client_workspace_id', input.workspaceId).maybeSingle()
  const ids = ((kit as { visual_identity?: { style_reference_asset_ids?: unknown } } | null)?.visual_identity?.style_reference_asset_ids)
  const chosen = (Array.isArray(ids) ? ids : []).filter((id): id is string => typeof id === 'string').slice(0, 2)
  if (chosen.length === 0 || chosen.every((id) => input.exampleAssetIds.includes(id))) return null
  const { data: assets } = await service.from('brand_kit_assets').select('id, storage_path').in('id', chosen).eq('client_workspace_id', input.workspaceId)
  const paths = chosen.map((id) => (assets as Array<{ id: string; storage_path: string }> | null)?.find((asset) => asset.id === id)?.storage_path).filter((path): path is string => Boolean(path))
  const layout: ReadingSlide[] = []
  const refPaths: string[] = []
  for (const [index, path] of paths.entries()) {
    const { data } = await service.storage.from(BRAND_KIT_BUCKET).download(path)
    if (!data) continue
    const bytes = Buffer.from(await data.arrayBuffer())
    const analysis = await analyseReferenceSlide({
      buffer: bytes,
      position: index + 1,
      visionTimeoutMs: 45_000,
      visionMaxRetries: 0,
      onCompletion: (completion) => {
        if (typeof completion.costUsd === 'number' && completion.costUsd > 0) input.onCost?.(completion.costUsd)
      },
    }).catch(() => null)
    const parts = (analysis?.components ?? []).map((component) => ({ role: component.role, box: component.box }))
    // A slide whose reading failed has no words to blank: shown to the painter, its old words would be copied.
    if (!analysis || analysis.status === 'analysis_failed' || !parts.some((part) => TEXT_ROLES.has(part.role))) continue
    const page = await measureExamplePage(bytes)
    const grey = await greyReferencePng(await blankExamplePng(bytes, parts, page.background))
    const greyPath = `${input.workspaceId}/${input.brandKitId}/style-sets/${input.roundId}/brand-grey/${index}.png`
    const { error } = await service.storage.from(BRAND_KIT_BUCKET).upload(greyPath, grey, { contentType: 'image/png', upsert: true })
    // The layout and its picture travel together: D and E never plan one layout and see another.
    if (error) continue
    refPaths.push(greyPath)
    layout.push({ position: layout.length + 1, slideClass: layout.length === 0 ? 'cover' : 'content', parts })
  }
  if (layout.length === 0) return null
  const keep = readingFromReference({ slides: layout, brandColours: input.brandColours }).keep.map((item) => item.text)
  return { layout, refPaths, keep }
}
