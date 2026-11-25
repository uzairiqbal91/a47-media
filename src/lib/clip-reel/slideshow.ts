/**
 * ENG-1178 (A9) — a photo slideshow: a story with no usable video plays its APPROVED carousel's
 * photos like a video (Asad, 7 Oct; Arab News style). Each photo pans or zooms slowly, each slide's
 * caption appears in sequence in the brand's reel style (A5/A6, the same layer as a reel, inside the
 * safe zone), and the length follows the slides, at most 60 s.
 *
 * Sound: the story's own video sound when one is given, otherwise silent (Andre, 7 Oct) — never an
 * AI voice and never added music. The slideshow KEEPS its carousel's sources and content class (it
 * is not a source-free reposted clip), and a person approves the finished video.
 *
 * Made on our server (ffmpeg), never inside the chat workflow bundle.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import type { Source } from '@/lib/content/sources'

import { planReelLayout, type KeepClearBand } from './brand-reel-layout'
import { ffmpegBinaryPath, probeMedia } from './compose-seventy-thirty'
import { SLIDESHOW_REEL_KIND, createClipReelContentOutput } from './create-reel-output'
import { loadReelBranding, type ReelBranding } from './reel-brand'
import { FLAT_FRAME_STDEV, pickCoverFrame } from './reel-cover'
import { fitReelHeadline, renderReelOverlay, sanitizeReelHeadline, styledHeadline } from './render-brand-reel-overlay'
import { plannerPrefsFor, plannerTemplateFor, type ReelStyleRecipe } from './reel-style-recipe'
import { resolveReelStyle } from './reel-style-store'
import { storeClipReel } from './store-reel'
import { withRenderSlot } from './render-gate'
import { slideshowCaption } from './slideshow-caption'
import { safeFetch } from '@/lib/net/safe-fetch'
import { fetchStoredPicture } from '@/lib/storage/stored-picture-fetch'
import { recordComposeCost } from './prepare-reel'

const execFileAsync = promisify(execFile)

export const SLIDESHOW_MAX_SECONDS = 60
export { SLIDESHOW_MAX_SLIDES }
/** Seconds each photo shows: enough to read its caption. */
export const SLIDE_SECONDS = 4
/** A slideshow under the reel minimum holds its last photo a little longer. */
const MIN_SECONDS = 8
const HEADLINE_TEXT_WIDTH = 900
const PHOTO_MAX_BYTES = 15 * 1024 * 1024
/** Every photo is read in parallel inside this; one that is slower is left out. */
const PHOTO_FETCH_BUDGET_MS = 25_000
/** The render's own ceiling (the slot is 300 s). */
const RENDER_TIMEOUT_MS = 150_000
const FPS = 30

import { MORNING_SLIDESHOW_MIN_PHOTOS, SLIDESHOW_MAX_SLIDES, slidesFromCarousel, tooFewPhotosReason, type SlideshowSlide } from './slideshow-slides'
import { MORNING_SLIDESHOW_OPERATION } from './video-budget'
import { morningVideoKitsEnabled } from './morning-kit'
import { foreignPieceFiles } from '@/lib/storage/piece-file-owner'
export { slidesFromCarousel, type SlideshowSlide }

/** Each slide's time on screen, fitting 60 s; a short slideshow is held to the reel minimum. PURE. */
export function slideTimings(count: number): number[] {
  if (count === 0) return []
  const each = Math.min(SLIDE_SECONDS, SLIDESHOW_MAX_SECONDS / count)
  const times = new Array<number>(count).fill(each)
  const total = each * count
  if (total < MIN_SECONDS) times[count - 1] += MIN_SECONDS - total
  return times.map((t) => Math.round(t * 100) / 100)
}

/** A slow zoom in, zoom out, or pan, alternating so consecutive photos do not move alike. PURE. */
export function kenBurns(index: number, seconds: number): string {
  const frames = Math.max(1, Math.round(seconds * FPS))
  const motion = index % 3
  // From the frame number, not the previous zoom: with one output frame per input frame (`d=1`)
  // zoompan starts every frame at zoom 1, so a "zoom - k" froze the photo (review, 9 Oct).
  const step = (0.15 / frames).toFixed(6)
  const zoom = motion === 1 ? `max(1.15-${step}*on,1.0)` : `min(1.0+${step}*on,1.15)`
  const x = motion === 2 ? `(iw-iw/zoom)*on/${frames}` : '(iw-iw/zoom)/2'
  return `scale=1350:2400:force_original_aspect_ratio=increase,crop=1350:2400,zoompan=z='${zoom}':d=1:x='${x}':y='(ih-ih/zoom)/2':s=1080x1920:fps=${FPS}`
}

/** The caption layer of one slide: the brand's reel headline box (and logo), inside the safe zone. */
export async function captionLayer(caption: string, branding: ReelBranding, recipe: ReelStyleRecipe | null, template: Parameters<typeof planReelLayout>[0]['template'], keepClear?: KeepClearBand[]): Promise<Buffer | null> {
  const textValue = styledHeadline(caption, recipe)
  let fits = sanitizeReelHeadline(textValue) ? fitReelHeadline(textValue, HEADLINE_TEXT_WIDTH) : []
  const logo = branding.logo && (recipe ? recipe.logo.show : true) ? branding.logo : null
  for (;;) {
    const layout = planReelLayout({
      template,
      sourceWidth: 1080,
      sourceHeight: 1920,
      headlineHeights: fits.map((fit) => fit.blockHeight),
      logo: logo ? { width: logo.width, height: logo.height, clearSpace: logo.clearSpace } : null,
      // ENG-1183 review — over real footage, the card keeps clear of its faces and burned-in text.
      ...(keepClear?.length ? { keepClear } : {}),
      ...(recipe ? { prefer: plannerPrefsFor(recipe) } : {}),
    })
    const fit = layout.headline ? fits[layout.headline.sizeIndex] : null
    // A caption is always shown for its whole slide (its "first seconds" timing is a reel's).
    const overlay = await renderReelOverlay({ layout, fit, colors: branding.colors, fontFamily: branding.fontFamily, logoPng: logo?.png ?? null, recipe: recipe ? { ...recipe, headline: { ...recipe.headline, timing: 'whole' } } : null })
    if (overlay.ok) return overlay.png
    fits = fits.slice((layout.headline?.sizeIndex ?? 0) + 1)
    if (fits.length === 0) return null
  }
}

/** The slideshow file: photos with motion, captions in sequence, the given sound or silence. */
export async function renderSlideshow(params: {
  photoPaths: string[]
  captions: string[]
  branding: ReelBranding
  recipe: ReelStyleRecipe | null
  template: Parameters<typeof planReelLayout>[0]['template']
  audioPath?: string | null
  workDir: string
  outPath: string
  timeoutMs?: number
  /** ENG-1291 — finished pages (words drawn on them): shown still, never zoomed. */
  still?: boolean
}): Promise<{ path: string; durationSeconds: number }> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  const count = params.photoPaths.length
  if (count === 0) throw new Error('no photos')
  const times = slideTimings(count)
  const layers: Array<string | null> = []
  for (const [i, caption] of params.captions.entries()) {
    const png = await captionLayer(caption, params.branding, params.recipe, params.template)
    if (!png) { layers.push(null); continue }
    const path = join(params.workDir, `caption-${i}.png`)
    await writeFile(path, png)
    layers.push(path)
  }
  // Each photo, then its caption layer looped only for that photo's seconds: a caption is blended
  // over its own slide, never over the whole video (review, 9 Oct: 12 full-length overlays tripled
  // the CPU of a 12-slide render).
  const inputs: string[] = []
  const parts: string[] = []
  let next = 0
  const segments: string[] = []
  params.photoPaths.forEach((path, i) => {
    inputs.push('-loop', '1', '-framerate', String(FPS), '-t', times[i].toFixed(2), '-i', path)
    const photo = next++
    const motion = params.still ? `scale=1080:1920,fps=${FPS}` : kenBurns(i, times[i])
    parts.push(`[${photo}:v]${motion},setsar=1,format=yuv420p,trim=duration=${times[i].toFixed(2)},setpts=PTS-STARTPTS[p${i}]`)
    const layer = layers[i]
    if (layer) {
      inputs.push('-loop', '1', '-framerate', String(FPS), '-t', times[i].toFixed(2), '-i', layer)
      const caption = next++
      parts.push(`[p${i}][${caption}:v]overlay=0:0:shortest=1,format=yuv420p[s${i}]`)
      segments.push(`[s${i}]`)
    } else {
      segments.push(`[p${i}]`)
    }
  })
  const total = times.reduce((a, b) => a + b, 0)
  const audioIndex = next
  if (params.audioPath) inputs.push('-t', total.toFixed(2), '-i', params.audioPath)
  else inputs.push('-f', 'lavfi', '-t', total.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo')
  parts.push(`${segments.join('')}concat=n=${count}:v=1:a=0[v]`)
  parts.push(`[${audioIndex}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=duration=${total.toFixed(2)}[a]`)
  await execFileAsync(binary, [
    '-hide_banner', '-nostdin', '-y',
    ...inputs,
    '-filter_complex', parts.join(';'),
    '-map', '[v]', '-map', '[a]',
    '-t', total.toFixed(2),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-r', String(FPS), '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', params.outPath,
  ], { timeout: params.timeoutMs ?? 180_000, maxBuffer: 8 * 1024 * 1024 })
  return { path: params.outPath, durationSeconds: total }
}

/** A public photo, read and normalised to a JPEG (any format the site serves). Null when unreadable. */
async function fetchPhoto(url: string, dest: string, timeoutMs: number): Promise<string | null> {
  try {
    // Photo addresses come partly from the web (image search): fetched SSRF-checked, every hop.
    // ENG-588 — the rest are our own stored pictures (a clean background, a kept photo in `A47`),
    // read with the service client.
    const res = await fetchStoredPicture(url, { signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)) }, safeFetch)
    if (!res.ok) return null
    const declared = Number(res.headers.get('content-length') ?? '0')
    if (declared > PHOTO_MAX_BYTES) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length === 0 || bytes.length > PHOTO_MAX_BYTES) return null
    // A text-only slide's "background" is a flat colour, not a photo: never played as one
    // (local test, 9 Oct: two cream slides between the photos).
    const { channels } = await sharp(bytes).greyscale().stats()
    if ((channels[0]?.stdev ?? 0) < FLAT_FRAME_STDEV) return null
    await writeFile(dest, await sharp(bytes).rotate().resize(2000, 2000, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer())
    return dest
  } catch {
    return null
  }
}

/** The render metadata of a carousel's selected render variant (where a painted carousel keeps its photos). */
export async function selectedVariantMetadata(service: SupabaseClient, carouselId: string): Promise<unknown> {
  const { data } = await service.from('content_render_variants').select('render_metadata').eq('content_output_id', carouselId).eq('is_selected', true).limit(1).maybeSingle()
  return (data as { render_metadata?: unknown } | null)?.render_metadata ?? null
}

/** Whether this carousel was made in this conversation (its run says so). */
export async function carouselFromConversation(service: SupabaseClient, carouselId: string, conversationId: string): Promise<boolean> {
  const { data } = await service.from('content_outputs').select('id, runs!inner (conversation_id)').eq('id', carouselId).maybeSingle()
  const runs = (data as { runs?: { conversation_id?: string | null } | Array<{ conversation_id?: string | null }> } | null)?.runs
  const run = Array.isArray(runs) ? runs[0] : runs
  return Boolean(run && run.conversation_id === conversationId)
}

export type SlideshowOutcome = { ok: true; contentOutputId: string; seconds: number } | { ok: false; reason: string }

/**
 * An approved carousel → a slideshow video piece in the same workspace (and conversation, from chat),
 * carrying the carousel's sources and content class, pending a person's approval. Never throws.
 */
export async function makeSlideshowFromCarousel(service: SupabaseClient, params: {
  workspaceId: string
  carouselId: string
  ownerUserId: string
  conversationId?: string | null
  audioPath?: string | null
  /**
   * ENG-1184 — chat's fallback: the carousel this conversation just made for the story (still
   * pending review) may be used; its photos already passed the brand's photo rules, and the
   * slideshow itself is approved by a person.
   */
  allowPendingFromConversation?: boolean
  /** ENG-1197 — a morning slideshow: its carousel's plan item, so its compute counts toward the day's video cap. */
  planItemId?: string | null
}, deps: { render?: typeof renderSlideshow } = {}): Promise<SlideshowOutcome> {
  const { data: carousel, error } = await service
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, review_status, carousel_copy, sources, content_class, content, language, runs (publisher_id)')
    .eq('id', params.carouselId)
    .eq('client_workspace_id', params.workspaceId)
    .maybeSingle()
  if (error || !carousel) return { ok: false, reason: 'That carousel could not be read.' }
  const row = carousel as { review_status: string; carousel_copy: unknown; sources: Source[] | null; content_class: string | null; content: unknown; language?: string | null; run_id?: string | null; runs?: { publisher_id?: string | null } | Array<{ publisher_id?: string | null }> | null }
  // Its photos and copy already passed the carousel's rules: only an approved (or posted) one is used.
  const approved = row.review_status === 'approved' || row.review_status === 'published'
  const fromThisChat = params.allowPendingFromConversation && params.conversationId && row.review_status === 'pending_review'
    && await carouselFromConversation(service, params.carouselId, params.conversationId)
  if (!approved && !fromThisChat) return { ok: false, reason: 'Only an approved carousel can become a slideshow. Approve it first.' }
  const named = slidesFromCarousel(row.carousel_copy, await selectedVariantMetadata(service, params.carouselId))
  // ENG-2375: our own stored pictures are read with the service key, and the copy that names them is its maker's
  // to edit. A picture that is not this carousel's is left out, like one that cannot be read.
  const run = Array.isArray(row.runs) ? row.runs[0] : row.runs
  const foreign = await foreignPieceFiles(service, {
    outputId: params.carouselId,
    runId: row.run_id ?? null,
    makerId: run?.publisher_id ?? null,
    workspaceId: params.workspaceId,
  }, named.map((slide) => slide.photoUrl))
  if (foreign === 'unknown') return { ok: false, reason: 'The carousel\'s photos could not be checked just now. Try again.' }
  if (foreign.length > 0) console.warn('[slideshow] photos that are not the carousel\'s own are left out', { carouselId: params.carouselId, count: foreign.length })
  const slides = named.filter((slide) => !foreign.includes(slide.photoUrl))
  if (slides.length === 0) return { ok: false, reason: 'This carousel has no photos to make a slideshow from.' }
  // ENG-1233 — a morning slideshow of one or two photos is not made (nothing is spent on it).
  if (params.planItemId && slides.length < MORNING_SLIDESHOW_MIN_PHOTOS) return { ok: false, reason: tooFewPhotosReason(slides.length) }

  const workDir = await mkdtemp(join(tmpdir(), `slideshow-${params.carouselId.slice(0, 8)}-`))
  try {
    // All at once, inside one deadline: a slow site never eats the slot (review, 9 Oct).
    const fetched = await Promise.all(slides.map((slide, i) => fetchPhoto(slide.photoUrl, join(workDir, `photo-${i}.jpg`), PHOTO_FETCH_BUDGET_MS)))
    const photos: string[] = []
    const captions: string[] = []
    fetched.forEach((path, i) => { if (path) { photos.push(path); captions.push(slides[i].caption) } })
    if (photos.length === 0) return { ok: false, reason: 'None of the carousel\'s photos could be read.' }
    if (params.planItemId && photos.length < MORNING_SLIDESHOW_MIN_PHOTOS) return { ok: false, reason: tooFewPhotosReason(photos.length) }
    const [branding, { data: ws }] = await Promise.all([
      loadReelBranding(service, params.workspaceId),
      service.from('client_workspaces').select('brand_kit_id, name').eq('id', params.workspaceId).maybeSingle(),
    ])
    const style = await resolveReelStyle(service, params.workspaceId, (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null, null)
    const template = style.recipe ? plannerTemplateFor(style.recipe) : style.template
    const out = join(workDir, 'slideshow.mp4')
    const startedAt = Date.now()
    // ENG-1291 (V12 M5) — with the video styles on, each photo is drawn as a page of the brand's reel
    // style (the photo in its picture box, the slide's words in its text space), shown still. Free: no
    // video pages. ENG-1332 — chat slideshows too, so Video styles is the one place a video's look is set.
    // A style with no picture box, or a page that cannot be drawn, falls back to the reel look (never
    // a slideshow without its photos, never a failed one).
    const kitFrames = morningVideoKitsEnabled()
      ? await drawKitSlides(service, params.workspaceId, (ws as { name?: string } | null)?.name ?? '', branding, photos, captions, workDir).catch((error: unknown) => {
        console.error('[slideshow] style pages could not be drawn; the reel look is used', { carouselId: params.carouselId, error: (error as Error).message })
        return null
      })
      : null
    const styled = kitFrames !== null
    const frames = kitFrames ?? photos
    // One render at a time on this server, like a reel's (ENG-1154).
    const rendered = await withRenderSlot(60_000, () => (deps.render ?? renderSlideshow)({ photoPaths: frames, captions: styled ? [] : captions, branding, recipe: style.recipe, template, audioPath: params.audioPath ?? null, workDir, outPath: out, timeoutMs: RENDER_TIMEOUT_MS, ...(styled ? { still: true } : {}) }))
    const probed = await probeMedia(rendered.path)
    const cover = await pickCoverFrame(rendered.path, Math.min(rendered.durationSeconds, SLIDE_SECONDS), workDir)
    const stored = await storeClipReel({ serviceClient: service, ownerUserId: params.ownerUserId, reelId: randomUUID(), videoPath: rendered.path, stillBytes: cover?.png ?? null })
    const headline = captions[0]
    const created = await createClipReelContentOutput(service, {
      kind: SLIDESHOW_REEL_KIND,
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      headline,
      // ENG-1225 — the caption its carousel posts with (and its web photos' credits), never the headline.
      caption: slideshowCaption(row, headline),
      slideshowOf: params.carouselId,
      // ENG-1224 — a morning slideshow: once a person approves it, it posts by itself in a video slot.
      morningPlanItemId: params.planItemId ?? null,
      // The carousel's own sources and class: a slideshow is not a source-free repost.
      sources: row.sources ?? [],
      contentClass: row.content_class,
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: probed.durationSeconds ?? rendered.durationSeconds,
      credit: '',
      footage: { source_post_url: null, owner_handle: '', licence_note: `Slideshow of carousel ${params.carouselId}` },
      ...(cover ? { coverSeconds: cover.seconds } : {}),
      ...(params.conversationId ? { conversationId: params.conversationId } : {}),
      language: row.language ?? 'en',
    })
    if (!created.ok) return { ok: false, reason: 'The slideshow could not be saved.' }
    // Its compute is recorded like a reel's, against its own run (its cost, ENG-1178).
    await recordComposeCost(service, {
      workspaceId: params.workspaceId,
      ownerUserId: params.ownerUserId,
      externalId: `${created.contentOutputId}:slideshow-compose`,
      seconds: (Date.now() - startedAt) / 1000,
      planItemId: params.planItemId ?? null,
      runId: created.runId,
      operation: params.planItemId ? MORNING_SLIDESHOW_OPERATION : 'slideshow_compose',
    })
    return { ok: true, contentOutputId: created.contentOutputId, seconds: rendered.durationSeconds }
  } catch (err) {
    console.error('[slideshow] failed', { carouselId: params.carouselId, error: (err as Error).message })
    return { ok: false, reason: 'The slideshow could not be made.' }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** ENG-1291 — each photo as a finished 9:16 page of the brand's reel style (JPEG paths); null when the style has no picture box. */
async function drawKitSlides(service: SupabaseClient, workspaceId: string, brandName: string, branding: ReelBranding, photos: readonly string[], captions: readonly string[], workDir: string): Promise<string[] | null> {
  // Loaded only here: the page renderer is heavy, and every other slideshow never needs it.
  const [{ composeKitStill }, { renderKitPage }, { VIDEO_CANVAS, fullFrameKitPage, isTemplateKit, kitPageFor, slidePageWithHeadline }, { resolveVideoKit }] = await Promise.all([
    import('./compose-kit-page'), import('./render-kit-page'), import('./video-kit'), import('./video-kit-store'),
  ])
  const { kit } = await resolveVideoKit(service, workspaceId, 'reel', null)
  // ENG-1856 — a reel template draws photos on its photo page (black and white when it says so).
  const photoPage = isTemplateKit(kit) ? kit.pages.reel_photo : undefined
  // ENG-1921 — and with the slide's headline, which the ready-made photo pages have no room for.
  const page = photoPage?.media ? slidePageWithHeadline(photoPage, kitPageFor(kit, 'reel')) : fullFrameKitPage(kitPageFor(kit, 'reel'), { keepWords: true })
  const mono = photoPage?.media?.treatment === 'black_and_white'
  if (!page.media) return null
  const colours = { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex }
  const frames: string[] = []
  for (const [i, photo] of photos.entries()) {
    const drawn = await renderKitPage({ page, format: 'reel', colours, text: { brandName, headline: captions[i] ?? '', page: { index: i + 1, total: photos.length } }, logo: branding.logo?.png ?? null, brandHeadingFont: branding.fontFamily })
    if (!drawn.mediaBox) return null
    const jpeg = await composeKitStill({ canvas: VIDEO_CANVAS.reel, pagePng: drawn.png, mediaBox: drawn.mediaBox, photo: { image: mono ? await sharp(photo).greyscale().toBuffer() : await sharp(photo).toBuffer() } })
    const path = join(workDir, `page-${i}.jpg`)
    await writeFile(path, jpeg)
    frames.push(path)
  }
  return frames
}
