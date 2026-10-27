/**
 * ENG-1549 — a mixed carousel (a video cover and photo slides) whose cover matches the style set
 * its slides were painted in. Andre, 27 Oct: 3:4 like every carousel; mixed first.
 *
 * Nothing is stored but a switch on the set (`brand_kit_reference_sets.video_cover`): the cover's
 * video style is built from the set's own plan each time it is needed, so it never shows up as a
 * separate video look, never counts toward the looks cap, and cannot outlive the set. Only a set the
 * generator made has a plan to build from.
 *
 * The page is a carousel video page (4:5, padded to 3:4 by the video carousel maker, as today): the
 * clip in the part of the slide the set's photo takes, the headline where the set puts it, on the
 * set's colours, with the brand logo where Brand Setup places it.
 */
import sharp from 'sharp'
import type { SupabaseClient } from '@supabase/supabase-js'

import { logoBoxFor } from '@/lib/brand/style-generation-plan'
import { brandStyleSpecSchema, type BrandStyleSpec } from '@/lib/brand/style-generations'
import { isUuid } from '@/lib/brand/reference-sets'
import { videoKitSchema, type KitPage, type VideoKit } from '@/lib/clip-reel/video-kit'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

type Box = { x: number; y: number; width: number; height: number }

/** The gap between the clip and the headline band, as a share of the page. */
const GAP = 0.03
/** Below this the clip box is too thin to read: the clip fills the page and the headline sits on a fade. */
const MIN_CLIP_HEIGHT = 0.36

const round = (value: number) => Math.round(value * 10000) / 10000

/** The smallest headline band a cover can carry two or three lines in (some plans mark a hairline box). */
const MIN_HEADLINE = { width: 0.6, height: 0.14 }
const EDGE = 0.04

/**
 * The plan's headline zone, grown to a readable band where the plan drew it too thin or narrow:
 * a top band grows down, a lower band grows up, and both stay on the page.
 */
export function readableHeadline(box: Box): Box {
  const width = Math.min(Math.max(box.width, MIN_HEADLINE.width), 1 - 2 * EDGE)
  const height = Math.max(box.height, MIN_HEADLINE.height)
  const x = Math.max(EDGE, Math.min(box.x, 1 - EDGE - width))
  const lower = box.y + box.height / 2 >= 0.5
  const y = lower ? Math.min(box.y + box.height - height, 1 - EDGE - height) : Math.max(0, Math.min(box.y, 1 - EDGE - height))
  return { x: round(x), y: round(Math.max(0, y)), width: round(width), height: round(height) }
}

/** A tall narrow face (Bebas Neue, Oswald, Anton…): the kit's condensed caps, as the painted slides show. */
export function isCondensedFace(name: string | null | undefined): boolean {
  return /bebas|condensed|oswald|anton|league gothic|compressed|narrow|teko|barlow condensed/i.test(name ?? '')
}

function headlineSlot(box: Box, colour: string, condensed: boolean): KitPage['texts'][number] {
  return {
    content: 'headline',
    box,
    align: 'left',
    verticalAlign: 'top',
    family: condensed ? 'condensed_sans' : 'sans',
    weight: 800,
    sizePx: condensed ? 76 : 58,
    lineHeight: 1.1,
    letterSpacingEm: -0.02,
    case: condensed ? 'upper' : 'as_written',
    italic: false,
    skewDeg: 0,
    colour,
    prefix: 'none',
    maxLines: 4,
    shadow: false,
  }
}

/**
 * The cover page for a set. PURE. `headline` is the set's cover headline zone (0–1 of the slide);
 * the clip takes the rest of the slide on the far side of it, or the whole slide under a fade when
 * the headline leaves too little room.
 */
export function videoCoverPage(input: {
  palette: BrandStyleSpec['palette']
  headline: Box | null
  logo: Box
  condensed?: boolean
}): KitPage {
  const headline = readableHeadline(input.headline ?? { x: 0.08, y: 0.62, width: 0.84, height: 0.22 })
  const lower = headline.y + headline.height / 2 >= 0.5
  const clip: Box = lower
    ? { x: 0, y: 0, width: 1, height: round(Math.max(0, headline.y - GAP)) }
    : { x: 0, y: round(headline.y + headline.height + GAP), width: 1, height: round(Math.max(0, 1 - headline.y - headline.height - GAP)) }
  const logo = { box: input.logo, shape: 'none' as const }
  if (clip.height >= MIN_CLIP_HEIGHT) {
    return {
      background: { kind: 'solid', colours: [input.palette.background] },
      media: { box: clip, radiusPx: 0 },
      scrims: [],
      // A short accent rule on the headline's side of the clip, as the painted sets mark the band.
      rules: [{ box: { x: Math.min(headline.x, 0.88), y: round(lower ? headline.y - GAP / 2 : headline.y + headline.height + GAP / 4), width: 0.12, height: 0.006 }, colour: input.palette.accent }],
      logo,
      texts: [headlineSlot(headline, input.palette.foreground, input.condensed === true)],
    }
  }
  // Too little room for a clip box: the clip fills the page, the headline on a fade of the set's ground.
  const fade: Box = lower
    ? { x: 0, y: round(Math.max(0, headline.y - 0.18)), width: 1, height: round(1 - Math.max(0, headline.y - 0.18)) }
    : { x: 0, y: 0, width: 1, height: round(Math.min(1, headline.y + headline.height + 0.18)) }
  return {
    background: { kind: 'solid', colours: [input.palette.background] },
    media: { box: { x: 0, y: 0, width: 1, height: 1 }, radiusPx: 0 },
    scrims: [{ box: fade, toward: lower ? 'bottom' : 'top', colour: input.palette.background, opacity: 0.9 }],
    rules: [],
    logo,
    texts: [headlineSlot(headline, input.palette.foreground, input.condensed === true)],
  }
}

/**
 * The carousel video style a set's cover is drawn with. PURE. Inside is the same page (a carousel
 * style needs one; only the cover is drawn from it here). Subtitles follow the brand's own choice.
 */
export function kitFromStyleSet(input: {
  spec: SetPlan
  logo: Box
  subtitlesShow: boolean
  /** The colours the painted cover actually shows behind and in its headline (`measureCoverColours`). */
  measured?: { band: string; text: string } | null
}): VideoKit {
  const headline = coverHeadlineBox(input.spec)
  const palette = input.measured
    ? { ...input.spec.palette, background: input.measured.band, foreground: input.measured.text }
    : input.spec.palette
  const page = videoCoverPage({ palette, headline, logo: input.logo, condensed: isCondensedFace(input.spec.headingFont) })
  return videoKitSchema.parse({
    version: 1,
    format: 'carousel',
    pages: { cover: page, inside: page },
    subtitles: { show: input.subtitlesShow, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 40 },
    pacing: { minSeconds: 5, maxSeconds: 60 },
  })
}

export function coverHeadlineBox(spec: BrandStyleSpec): Box | null {
  const cover = spec.roles.find((role) => role.role === 'cover')
  return cover?.zones.find((zone) => zone.name === 'headline')?.box ?? cover?.zones[0]?.box ?? null
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`
const luminance = ([r, g, b]: number[]) => {
  const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!)
}
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x! + 0.05) / (y! + 0.05)
}

/**
 * The colours the painted cover shows in its headline zone: the most common colour (the band behind
 * the words) and the most common one that reads on it (the words). The painter is shown the brand's
 * colours but places them itself, so the plan's palette alone does not say which is the band.
 */
export async function measureCoverColours(png: Buffer, box: Box): Promise<{ band: string; text: string } | null> {
  const meta = await sharp(png).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  if (!W || !H) return null
  const left = Math.max(0, Math.floor(box.x * W))
  const top = Math.max(0, Math.floor(box.y * H))
  const width = Math.min(W - left, Math.ceil(box.width * W))
  const height = Math.min(H - top, Math.ceil(box.height * H))
  if (width < 8 || height < 8) return null
  const { data, info } = await sharp(png).extract({ left, top, width, height }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const counts = new Map<string, { n: number; sum: number[] }>()
  for (let i = 0; i < data.length; i += info.channels * 2) {
    const rgb = [data[i]!, data[i + 1]!, data[i + 2]!]
    const key = rgb.map((v) => v >> 4).join(',')
    const entry = counts.get(key) ?? { n: 0, sum: [0, 0, 0] }
    entry.n += 1
    entry.sum = entry.sum.map((v, k) => v + rgb[k]!)
    counts.set(key, entry)
  }
  const sorted = [...counts.values()].sort((a, b) => b.n - a.n)
  const total = sorted.reduce((sum, entry) => sum + entry.n, 0)
  // A headline over a photo has no one band colour: the plan's palette is safer than a photo colour.
  if (!sorted[0] || sorted[0].n / total < 0.4) return null
  const ranked = sorted.map((entry) => entry.sum.map((v) => v / entry.n))
  const band = ranked[0]!
  const text = ranked.slice(1, 12).find((colour) => contrast(colour, band) >= 3)
    ?? (luminance(band) > 0.4 ? [17, 17, 17] : [255, 255, 255])
  return { band: hex(band[0]!, band[1]!, band[2]!), text: hex(text[0]!, text[1]!, text[2]!) }
}

/** The set's plan, when the generator made it and its video cover is on. Null otherwise. */
export async function videoCoverSpecForSet(
  service: SupabaseClient,
  workspaceId: string,
  setId: string,
  options: { requireOn: boolean } = { requireOn: true },
): Promise<SetPlan | null> {
  if (!isUuid(workspaceId) || !isUuid(setId)) return null
  const { data: set, error } = await service
    .from('brand_kit_reference_sets')
    .select('id, video_cover, generated_variation_id')
    .eq('id', setId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(`video cover: could not read the set: ${error.message}`)
  const row = set as { video_cover?: boolean; generated_variation_id?: string | null } | null
  if (!row?.generated_variation_id || (options.requireOn && row.video_cover !== true)) return null
  const { data: variation, error: variationError } = await service
    .from('brand_style_variations')
    .select('spec, paint_state, brand_style_generations!inner(client_workspace_id, inputs)')
    .eq('id', row.generated_variation_id)
    .eq('brand_style_generations.client_workspace_id', workspaceId)
    .maybeSingle()
  if (variationError) throw new Error(`video cover: could not read the set's plan: ${variationError.message}`)
  const spec = brandStyleSpecSchema.safeParse((variation as { spec?: unknown } | null)?.spec)
  if (!spec.success) return null
  const slides = (variation as { paint_state?: { slides?: Array<{ path?: unknown; role?: unknown }> } } | null)?.paint_state?.slides ?? []
  const coverPath = (slides.find((slide) => slide.role === 'cover') ?? slides[0])?.path
  const round = (variation as { brand_style_generations?: { inputs?: { brand?: { headingFont?: unknown } } } | Array<{ inputs?: { brand?: { headingFont?: unknown } } }> } | null)?.brand_style_generations
  const headingFont = (Array.isArray(round) ? round[0] : round)?.inputs?.brand?.headingFont
  return { ...spec.data, coverPath: typeof coverPath === 'string' ? coverPath : null, headingFont: typeof headingFont === 'string' ? headingFont : null }
}

/** How long the painted cover may take to read before the plan's palette is used instead. */
const MEASURE_BUDGET_MS = 5_000

/**
 * The painted cover's colours, or null (the plan's palette is used). Never throws, and gives up after
 * a few seconds: it runs inside the morning video carousel's time budget.
 */
export async function coverColours(service: SupabaseClient, spec: SetPlan): Promise<{ band: string; text: string } | null> {
  const box = coverHeadlineBox(spec)
  if (!spec.coverPath || !box) return null
  const measure = async () => {
    const { data } = await service.storage.from(BRAND_KIT_BUCKET).download(spec.coverPath!)
    if (!data) return null
    return measureCoverColours(Buffer.from(await data.arrayBuffer()), box)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      measure(),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), MEASURE_BUDGET_MS) }),
    ])
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export type SetPlan = BrandStyleSpec & { coverPath?: string | null; headingFont?: string | null }

export async function brandLogoBox(service: SupabaseClient, workspaceId: string): Promise<Box> {
  const { data } = await service.from('brand_kits').select('logo_placement').eq('client_workspace_id', workspaceId).maybeSingle()
  return logoBoxFor((data as { logo_placement?: unknown } | null)?.logo_placement ?? null)
}

/**
 * The video cover style for the carousel a run made, or null for today's look: the run's style set
 * (its stored choice, which follows the version on screen) must be one of this brand's sets, made by
 * the generator, with its video cover on. Any read that fails gives null, never a failed carousel.
 */
export async function videoCoverKitForRun(
  service: SupabaseClient,
  workspaceId: string,
  runId: string | null | undefined,
  subtitlesShow: boolean,
): Promise<VideoKit | null> {
  try {
    if (!runId || !isUuid(runId)) return null
    const { data: run } = await service.from('runs').select('metadata').eq('id', runId).eq('client_workspace_id', workspaceId).maybeSingle()
    // The stored choice is only a pointer: the set is re-read below, scoped to this brand.
    const choice = ((run as { metadata?: { style_choice?: unknown } | null } | null)?.metadata?.style_choice ?? null) as { setId?: unknown; medium?: unknown } | null
    if (typeof choice?.setId !== 'string' || (choice.medium != null && choice.medium !== 'carousel')) return null
    const spec = await videoCoverSpecForSet(service, workspaceId, choice.setId)
    if (!spec) return null
    const [logo, measured] = await Promise.all([brandLogoBox(service, workspaceId), coverColours(service, spec)])
    return kitFromStyleSet({ spec, logo, subtitlesShow, measured })
  } catch (error) {
    console.warn('[video-cover] using the brand\'s video style instead:', error instanceof Error ? error.message : error)
    return null
  }
}

/** ENG-1549 — the cover as a small picture (grey panel where the clip goes). Free: no video is made. */
export async function previewVideoCover(service: SupabaseClient, workspaceId: string, spec: SetPlan): Promise<string> {
  const [{ loadReelBranding }, { renderVideoKitPreview }] = await Promise.all([
    import('@/lib/clip-reel/reel-brand'),
    import('@/lib/clip-reel/video-kit-preview'),
  ])
  const [branding, logo, measured, { data: workspace }] = await Promise.all([
    loadReelBranding(service, workspaceId),
    brandLogoBox(service, workspaceId),
    coverColours(service, spec),
    service.from('client_workspaces').select('name').eq('id', workspaceId).maybeSingle(),
  ])
  const kit = kitFromStyleSet({ spec, logo, subtitlesShow: false, measured })
  return renderVideoKitPreview(kit, branding, (workspace as { name?: string } | null)?.name ?? '', 'cover')
}
