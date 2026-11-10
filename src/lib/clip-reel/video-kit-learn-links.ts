/**
 * ENG-1274 (V10, part 2) — learn a video style from 2 to 6 example links, in the background (the
 * route answers at once; the card shows "Learning…").
 *
 *  - Video carousel: Instagram carousel posts. Each post's slides are read; the cover, the inside
 *    pages (up to 2 a post) and the last page are analysed, and `kitFromPages` agrees on the look.
 *  - Reel: reel links (Instagram, TikTok, X). One frame from early in each video is analysed as a
 *    9:16 page: the publisher layer (headline, logo, the box the footage sits in) is what repeats.
 *
 * An example that cannot be read (private, blocked, not a carousel) is named with its reason, never
 * guessed; fewer than 2 readable examples fail the style plainly. The style is saved waiting for a
 * person's check (status ready), like one learned from a picture. Every Apify run is recorded.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { analyseReferenceSlide, type ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { acquireSocialVideo, classifyReelSourceUrl, resolveSocialPostMedia } from '@/lib/ingest/social-post-media'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'

import { ffmpegBinaryPath } from './compose-seventy-thirty'
import type { CostSink } from './fetch-instagram-clip'
import { VIDEO_CANVAS, videoKitSchema, type VideoFormat } from './video-kit'
import type { ReelCostRef } from './reel-watch'
import { describeRead, kitFromTemplateRead } from './reel-template-kit'
import { readReelTemplateFromLink } from './reel-template-reader'
import { groundColourOf, inBrandColours, kitFromPages, luminance } from './video-kit-learn'

const execFileAsync = promisify(execFile)

/** ENG-1281 — the vision reads of a style's examples, in the cost ledger (recorded, never charged). */
export const VIDEO_STYLE_LEARN_OPERATION = 'video_style_learn' as const
type OnCompletion = (completion: OpenRouterCompletion) => Promise<void>

/** The vision model could not be reached: not the example's fault, so the operator is told to try again. */
function visionDown(a: ReferenceSlideAnalysis): boolean {
  return a.warnings.some((w) => /^vision_(unavailable|failed)/.test(w))
}

/** Carousels: example posts agree on the look. A reel look is copied from ONE reel (ENG-2018). */
export const VIDEO_STYLE_EXAMPLES_MIN = 2
export const VIDEO_STYLE_EXAMPLES_MAX = 6
const INSIDE_PER_POST = 2
// One frame 1.5 s in is all that is read; six examples download side by side into a 512 MB /tmp.
const SOURCE_MAX_BYTES = 60 * 1024 * 1024
const BUSY = 'could not be read just now'

export interface VideoStyleExample { url: string; error?: string }

export type ExampleRead = { analysed: Analysed } | { error: string; busy?: boolean }
type Read = ExampleRead
type Analysed = { cover?: ReferenceSlideAnalysis; inside: ReferenceSlideAnalysis[]; end?: ReferenceSlideAnalysis; grounds: string[] }
export type ExampleReadDeps = {
  resolvePost?: typeof resolveSocialPostMedia
  acquire?: typeof acquireSocialVideo
  analyse?: typeof analyseReferenceSlide
  downloadImage?: typeof downloadImageAsBase64
  frameOf?: (videoPath: string, workDir: string, seconds?: number) => Promise<Buffer>
}

async function frameAt(videoPath: string, workDir: string, seconds: number = REEL_FRAME_SECONDS[0]): Promise<Buffer> {
  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) throw new Error('ffmpeg is not available')
  const out = join(workDir, `frame-${seconds}-${Date.now()}.jpg`)
  await execFileAsync(ffmpeg, ['-y', '-ss', String(seconds), '-i', videoPath, '-frames:v', '1', '-q:v', '2', out], { timeout: 20_000 })
  return readFile(out)
}

/**
 * Where an example reel is looked at, in order. 1.5 s is past a black first frame, and most
 * publishers' headline layer is already on. ENG-1895 (staging, 4 Nov): one reel's headline came on
 * later, so the single 1.5 s frame read "No headline was found" 1 time in 3. The later frames are
 * read only when an earlier one shows no headline over a video box, so a usual reel costs one read.
 */
export const REEL_FRAME_SECONDS = [1.5, 4, 7] as const

/** The frame shows the publisher's layer: a headline AND a box the footage sits in. PURE. */
export function showsHeadlineOverVideo(analysis: ReferenceSlideAnalysis): boolean {
  return analysis.status === 'analysed'
    && analysis.components.some((c) => c.role === 'headline')
    && analysis.components.some((c) => c.role === 'media' || c.role === 'screenshot' || c.role === 'figure')
}

async function readCarousel(url: string, sink: { service: SupabaseClient; workspaceId: string; actorUserId: string }, canvas: { width: number; height: number }, deps: ExampleReadDeps, onCompletion: OnCompletion): Promise<Read> {
  const media = await (deps.resolvePost ?? resolveSocialPostMedia)(url, sink).catch(() => null)
  if (!media) return { error: 'could not be read (private, removed, or not an Instagram post)' }
  // A video page (Evolving AI's are all video) is read from its cover frame: the page's layout is drawn on it.
  const images = media.slides.flatMap((s) => (s.kind === 'image' ? [{ index: s.index, url: s.url }] : s.posterUrl ? [{ index: s.index, url: s.posterUrl }] : []))
  if (media.slides.length < 2 || images.length < 2) return { error: 'is not a carousel' }
  const picks = [images[0], ...images.slice(1, -1).slice(0, INSIDE_PER_POST), images[images.length - 1]]
  const analyse = deps.analyse ?? analyseReferenceSlide
  const read = await Promise.all(picks.map(async (slide) => {
    const image = await (deps.downloadImage ?? downloadImageAsBase64)(slide.url).catch(() => null)
    if (!image) return null
    const buffer = Buffer.from(image.base64, 'base64')
    const [analysis, ground] = await Promise.all([
      analyse({ buffer, position: slide.index, canvas, visionTimeoutMs: 60_000, visionMaxRetries: 1, onCompletion }).catch(() => null),
      groundColourOf(buffer).catch(() => null),
    ])
    return analysis && ground ? { analysis, ground } : null
  }))
  const usable = (r: (typeof read)[number]) => (r && r.analysis.status === 'analysed' ? r : null)
  const [cover, ...rest] = read.map(usable)
  const end = rest.length > 1 ? rest[rest.length - 1] : null
  const inside = (rest.length > 1 ? rest.slice(0, -1) : rest).filter((r): r is { analysis: ReferenceSlideAnalysis; ground: string } => Boolean(r))
  if (!inside.length) return read.some((r) => r && visionDown(r.analysis)) ? { error: BUSY, busy: true } : { error: 'its pages could not be read' }
  return { analysed: { cover: cover?.analysis, inside: inside.map((r) => r.analysis), end: end?.analysis, grounds: inside.map((r) => r.ground) } }
}

/** ENG-1548 — one example reel read as a 9:16 page (also the reel style generator's reader). */
export async function readReel(url: string, sink: CostSink & { workspaceId: string }, deps: ExampleReadDeps, onCompletion: OnCompletion): Promise<Read> {
  const target = classifyReelSourceUrl(url)
  if (!target.ok || target.platform === 'youtube') return { error: 'is not an Instagram, TikTok or X video post' }
  const workDir = await mkdtemp(join(tmpdir(), 'video-style-learn-'))
  try {
    const acquired = await (deps.acquire ?? acquireSocialVideo)(target, { destDir: workDir, maxBytes: SOURCE_MAX_BYTES, sink }).catch(() => null)
    if (!acquired?.ok) return { error: 'could not be downloaded (private or removed)' }
    // The first frame that shows the publisher's layer wins; with none, the first readable frame is
    // learned from as before (and says plainly what is missing).
    let first: { analysis: ReferenceSlideAnalysis; ground: string } | null = null
    let opened = false
    for (const seconds of REEL_FRAME_SECONDS) {
      const frame = await (deps.frameOf ?? frameAt)(acquired.path, workDir, seconds).catch(() => null)
      if (!frame) continue
      opened = true
      const [analysis, ground] = await Promise.all([
        (deps.analyse ?? analyseReferenceSlide)({ buffer: frame, position: 1, canvas: VIDEO_CANVAS.reel, visionTimeoutMs: 60_000, visionMaxRetries: 1, onCompletion }).catch(() => null),
        groundColourOf(frame).catch(() => null),
      ])
      if (analysis && visionDown(analysis)) return first ? { analysed: { inside: [first.analysis], grounds: [first.ground] } } : { error: BUSY, busy: true }
      if (!analysis || !ground || analysis.status !== 'analysed') continue
      if (showsHeadlineOverVideo(analysis)) return { analysed: { inside: [analysis], grounds: [ground] } }
      first ??= { analysis, ground }
    }
    if (first) return { analysed: { inside: [first.analysis], grounds: [first.ground] } }
    return { error: opened ? 'could not be read' : 'could not be opened' }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * Learn the style on row `styleId` (status learning) from its examples. Never throws: the row ends
 * `ready` (waiting for a person) or `failed` with a plain reason, and each example says how it went.
 */
export async function learnVideoKitFromLinks(
  service: SupabaseClient,
  styleId: string,
  actorUserId: string,
  deps: ExampleReadDeps = {},
  /** V11 — a reference pasted in chat is one example. */
  minExamples: number = VIDEO_STYLE_EXAMPLES_MIN,
  /** ENG-1281 — a chat reference's reads also go on its video's cost record. */
  costRefs?: ReelCostRef[],
): Promise<'ready' | 'failed'> {
  const { data } = await service.from('brand_reel_styles').select('id, client_workspace_id, format, examples, status, origin').eq('id', styleId).maybeSingle()
  const row = data as { id: string; client_workspace_id: string; format: VideoFormat; examples: VideoStyleExample[]; status: string; origin?: string | null } | null
  if (!row || row.status !== 'learning') return 'failed'
  const sink = { service, workspaceId: row.client_workspace_id, actorUserId }
  const canvas = VIDEO_CANVAS[row.format]
  const onCompletion: OnCompletion = async (completion) => {
    const recorded = await recordOpenRouterCost(service, { workspaceId: row.client_workspace_id, actorUserId, operation: VIDEO_STYLE_LEARN_OPERATION, completion }).catch(() => ({ recorded: false as const }))
    costRefs?.push({ provider: 'openrouter', externalId: completion.requestId ?? null, costUsd: completion.costUsd ?? null, recorded: recorded.recorded })
  }
  const results = await Promise.all(row.examples.map(async (example) => {
    const read = row.format === 'reel' ? await readReel(example.url, sink, deps, onCompletion) : await readCarousel(example.url, sink, canvas, deps, onCompletion)
    return { example, read }
  }))
  const examples: VideoStyleExample[] = results.map(({ example, read }) => ('error' in read ? { url: example.url, error: `This example ${read.error}.` } : { url: example.url }))
  const good = results.flatMap(({ read }) => ('analysed' in read ? [read.analysed] : []))
  const fail = async (reason: string) => {
    await service.from('brand_reel_styles').update({ status: 'failed', error: reason.slice(0, 500), examples, updated_at: new Date().toISOString() }).eq('id', styleId).eq('status', 'learning')
    return 'failed' as const
  }
  if (good.length < minExamples && results.some(({ read }) => 'busy' in read && read.busy)) return fail('The examples could not be read just now. Try again in a minute.')
  if (good.length < minExamples) return fail(`Only ${good.length} of ${row.examples.length} examples could be read. Add others, or use a picture of the look.`)
  const grounds = good.flatMap((g) => g.grounds)
  // The middle page colour by brightness: it decides a light or a dark starting look.
  const ground = [...grounds].sort((a, b) => luminance(a) - luminance(b))[Math.floor(grounds.length / 2)]
  const learned = kitFromPages({
    format: row.format,
    ground,
    inside: good.flatMap((g) => g.inside),
    cover: good.find((g) => g.cover)?.cover ?? null,
    end: good.find((g) => g.end)?.end ?? null,
  })
  if (!learned.ok) return fail(learned.reason)
  // ENG-1890 — a reference pasted in chat lends its layout and type, never its colours: the look is
  // drawn in the brand's own (a brand's own example reels are already in its colours, and stay as read).
  const chatReference = row.origin === 'chat_reference'
  const recoloured = chatReference ? videoKitSchema.safeParse(inBrandColours(learned.kit)) : null
  const kit = recoloured?.success ? recoloured.data : learned.kit
  const notes = recoloured?.success ? [...learned.notes, 'Colours are the brand\'s own; the layout and type come from the example.'] : learned.notes
  const { error } = await service.from('brand_reel_styles').update({
    status: 'ready',
    kit,
    description: notes.join(' ').slice(0, 500),
    examples,
    error: null,
    updated_at: new Date().toISOString(),
  }).eq('id', styleId).eq('status', 'learning')
  if (error) return fail('The style could not be saved.')
  return 'ready'
}

/**
 * ENG-2018 — a reel look from ONE example reel, read across the whole video by the reel reader
 * (ENG-1851) and built into a template (ENG-1852): its title, name card, main screen, end card,
 * subtitles and pace, not one still frame. Several reels are never blended (Andre, 10 Nov: examples
 * that disagree make a look none of them has; production, 9 Nov: A47 News's photo-over-video reels
 * came out as video over an empty block). Runs in a durable step: the read takes about a minute, at
 * worst about 15. Saved waiting for a person's check; the reads are recorded, never charged.
 * Never throws: the row ends `ready` or `failed` with a plain reason.
 */
export async function learnReelKitFromLink(
  service: SupabaseClient,
  job: { styleId: string; workspaceId: string; actorUserId: string },
  deps: { read?: typeof readReelTemplateFromLink } = {},
): Promise<'ready' | 'failed'> {
  const { styleId, workspaceId, actorUserId } = job
  const { data, error: readError } = await service.from('brand_reel_styles').select('id, client_workspace_id, format, examples, status').eq('id', styleId).eq('client_workspace_id', workspaceId).maybeSingle()
  // A database blip is not the reel's fault: the workflow marks the style failed and says to try again.
  if (readError) throw new Error(`the style could not be loaded: ${readError.message}`)
  const row = data as { id: string; client_workspace_id: string; format: VideoFormat; examples: VideoStyleExample[] | null; status: string } | null
  if (!row || row.status !== 'learning' || row.format !== 'reel') return 'failed'
  const url = row.examples?.[0]?.url
  const fail = async (reason: string, examples: VideoStyleExample[] = row.examples ?? []) => {
    await service.from('brand_reel_styles').update({ status: 'failed', error: reason.slice(0, 500), examples, updated_at: new Date().toISOString() }).eq('id', styleId).eq('status', 'learning')
    return 'failed' as const
  }
  if (!url) return fail('Paste the link of one reel to copy.')
  const onCompletion: OnCompletion = async (completion) => {
    await recordOpenRouterCost(service, { workspaceId: row.client_workspace_id, actorUserId, operation: VIDEO_STYLE_LEARN_OPERATION, completion }).catch(() => undefined)
  }
  const sink = { service, workspaceId: row.client_workspace_id, actorUserId }
  // A video call that failed after it may have been billed is named for ops, never taken as free.
  const onUnknownCost = () => console.warn('[learn-reel-look] a read may have been billed but its cost is unknown', { styleId, workspaceId })
  const result = await (deps.read ?? readReelTemplateFromLink)(url, sink, {}, onCompletion, onUnknownCost).catch(() => ({ ok: false as const, error: 'could not be read', busy: false }))
  if (!result.ok) {
    return result.busy
      ? fail('The reel could not be read just now. Try again in a minute.', [{ url }])
      : fail(`This reel ${result.error}. Try another one.`, [{ url, error: `This reel ${result.error}.` }])
  }
  let kit
  try {
    kit = kitFromTemplateRead(result.read)
  } catch {
    return fail('This reel has no screen that footage could play on. Try another one.', [{ url, error: 'This reel has no screen that footage could play on.' }])
  }
  const { data: saved, error } = await service.from('brand_reel_styles').update({
    status: 'ready',
    kit,
    description: describeRead(result.read).join(' · ').slice(0, 500),
    examples: [{ url }],
    error: null,
    updated_at: new Date().toISOString(),
  }).eq('id', styleId).eq('status', 'learning').select('id').maybeSingle()
  if (error) return fail('The style could not be saved.', [{ url }])
  // Removed, or already given up on, while the reel was read: nothing was saved, so it is not ready.
  return saved ? 'ready' : 'failed'
}

/** ENG-2018 — the background job never ran, or ran out of retries: the card says so instead of "Learning…" forever. */
export async function failReelLearning(service: SupabaseClient, styleId: string, reason: string): Promise<void> {
  await service.from('brand_reel_styles').update({ status: 'failed', error: reason.slice(0, 500), updated_at: new Date().toISOString() }).eq('id', styleId).eq('status', 'learning')
}
